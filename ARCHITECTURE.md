# Signal K Camera Tracker Architecture

> DRAFT 1 — 2026-12-07. Requirements live in [SPEC.md](SPEC.md); this document says how the plugin is built. Items marked **ASSUMPTION** depend on an open question in SPEC.md §13.

## 1. Overview

The plugin runs inside the Signal K server (Node.js). A **tracker** owns one **track session** per camera. Each control tick it reads own-ship pose and the target from Signal K, computes the aim in the camera's frame, and sends it through a **camera driver**. A webapp and a Freeboard-SK plotter extension talk to the plugin through its REST and PUT API.

```
                 Signal K server (Node 22)
 ┌──────────────────────────────────────────────────────────────────┐
 │  signalk-camera-tracker plugin                                   │
 │                                                                  │
 │  ┌────────────┐   ┌─────────────┐   ┌───────────────────────┐    │
 │  │ PoseSource │   │ TargetSource│   │  Session manager      │    │
 │  │ heading,   │   │ AIS / fused │   │  one Tracker per      │    │
 │  │ attitude,  │   │ / manual    │   │  camera, state machine│    │
 │  │ position   │   └──────┬──────┘   └──────────┬────────────┘    │
 │  └─────┬──────┘          │                     │ every tick      │
 │        │                 ▼                     ▼                 │
 │        │          ┌────────────────────────────────────┐         │
 │        └─────────►│  Geometry (pure functions)         │         │
 │                   │  bearing/range → pan, tilt, zoom   │         │
 │                   └──────────────────┬─────────────────┘         │
 │                                      ▼                           │
 │                   ┌────────────────────────────────────┐         │
 │  ┌─────────────┐  │  CameraDriver interface            │         │
 │  │ HTTP routes │  │   OnvifDriver     DahuaDriver      │         │
 │  │ PUT handlers│  └──────────────┬──────────┬──────────┘         │
 │  │ deltas      │                 │ SOAP     │ HTTP (digest)      │
 │  └──────┬──────┘                 ▼          ▼                    │
 └─────────┼──────────────────────────  PTZ camera(s)  ─────────────┘
           │
   ┌───────┴──────────────┐
   │ Webapp (plugin UI)   │   Freeboard-SK plotter extension
   │ video, target picker │   (panel/widget iframe + overlays via
   │ calibration, status  │    signalk-plotterext-bus)
   └──────────────────────┘
```

Design choices that shape everything else:

- **Pure geometry, thin I/O.** All pointing math is plain functions with no Signal K or camera dependency, so it is unit-testable with synthetic poses.
- **One driver interface, two backends.** SPEC §12: ONVIF is generic, the Dahua native API gives true feedback. The tracker only sees the interface and each driver's declared capabilities.
- **One session per camera, sessions never share a target loop.** Several cameras can track the same or different targets independently.

## 2. System Components

### 2.1 PoseSource

Owns own-ship state: position, heading (true, or magnetic plus variation), COG/SOG, roll, pitch, rate of turn.

- Subscribes to `navigation.*` on `vessels.self` through `app.streambundle` (or `app.subscriptionmanager`).
- Keeps the last value, timestamp and source of each path, and answers `poseAt(t)`: heading advanced with rate of turn, position advanced with COG/SOG, roll/pitch held (measured at 0.7-1 Hz at rest, SPEC §13). Marks the pose stale when heading is older than a configurable limit.
- Prefers `headingTrue`; falls back to `headingMagnetic + magneticVariation`.

### 2.2 TargetSource

Resolves a target reference to a current `Target` (SPEC §4).

- `ais`: `vessels.<urn:mrn:imo:mmsi:…>` position, COG, SOG, `design.length.value.overall`.
- `fused`: `targets.<type>:<id>`; reads `sameAs` and, if it points at an AIS vessel, uses the AIS identity for display and the fresher position of the two. Null position = track lost.
- `position`: a fixed lat/lon with an optional name. Waypoints are read by the webapp and sent as positions.
- `targetAt(t)` extrapolates by COG/SOG (same dead-reckoning approach as signalk-target-fusion).
- Candidate list for the UI: vessels within a configurable range, plus fused targets.

### 2.3 Geometry

Pure functions, no state, in `src/geometry/`: `angles.ts` (wrapping and unit helpers), `earth.ts` (great-circle distance and bearing, small offsets) and `aim.ts` (`computeAim`, `hfovAtZoom`). Input: own pose, target, camera mounting, the camera's resolved height and its limits (`CameraLimits`). Output: `Aim { pan, tilt, zoom, reachable, reason?, info }`, where `info` carries range, true and relative bearing and depression for display.

Units: Signal K quantities (heading, roll, pitch, bearings) in radians, positions in degrees, distances in metres; camera-facing pan, tilt and field of view in degrees; zoom as optical magnification (drivers translate to wire units).

- Camera position: the GPS position plus the mounting offsets (forward, starboard) rotated by heading.
- Range and bearing: great-circle (haversine).
- Depression: `atan2(cameraHeight − targetHeight, range) + range / (2 · 7/6 · R)`, i.e. with standard refraction, which also reproduces the horizon dip.
- Boat attitude: the direction to the target is built in a heading-aligned frame (x forward, y starboard, z down) and rotated by the inverse of pitch and roll, so pan and tilt are in the boat's own frame where the camera is mounted. Missing attitude means no correction. Roll is positive to starboard, pitch positive bow up (Signal K).
- Pan: `panZero + panSign · bodyPan`, wrapped into the camera's range; tilt: the body-frame depression for an `upright` mount, its negative for an `inverted` mount (an assumption to confirm during mounting calibration, M9).
- Reachability: a pan in the dead zone (355° to 360° on the reference camera) or a tilt outside the limits sets `reachable: false` with `pan-dead-zone` or `tilt-limit`, and `pan`/`tilt` are clamped to the nearest reachable pose so the tracker can hold there. A miss of 0.25° or less counts as reachable.
- Zoom: the magnification at which the target (AIS length or the default size) fills `zoomFillFraction` of the frame width, from `tan(hfov/2) = tan(hfovWide/2) / zoom`, clamped to the camera's zoom range. `hfovWide` is the horizontal field of view at zoom 1 and is not provided by ONVIF; it will be a per-camera setting.
- Camera height defaults to `design.airHeight`, overridable per camera; the caller resolves it.

### 2.4 CameraDriver (interface) and drivers

```ts
interface CameraDriver {
  readonly id: string;
  capabilities(): Promise<CameraCaps>; // pan/tilt/zoom ranges, speeds, presets, feedback: 'true'|'commanded'|'none'
  moveAbsolute(
    a: { pan: number; tilt: number; zoom?: number },
    speed?: number,
  ): Promise<void>;
  moveVelocity(v: { pan: number; tilt: number; zoom?: number }): Promise<void>;
  stop(): Promise<void>;
  gotoPreset(token: string): Promise<void>;
  pose(): Promise<{ pan: number; tilt: number; zoom: number; moving: boolean }>; // honest about feedback quality
  close(): void;
}
```

All angles at the interface are degrees in the camera's own native frame (pan 0-355°, tilt as the camera reports it). Drivers translate to and from their wire units.

- **OnvifDriver.** Own minimal SOAP client (`onvif-soap.ts`: WS-Security UsernameToken digest stamped with the camera's own clock, regex parsing of the few responses used). Maps ONVIF's −1…1 spaces to degrees from the per-camera mapping. Declares `feedback: 'commanded'` and answers `pose()` from the last command, so the camera is not polled while it moves.
- **DahuaDriver.** HTTP digest to `/cgi-bin/ptz.cgi` (`PositionABS`, `start|stop` with `Left|Right|Up|Down|LeftUp|…`, `GotoPreset`, `getStatus`) and `configManager.cgi` for reads. Declares `feedback: 'true'`. Native units are already degrees.
- `zoom-calibration.ts` wraps a driver when the camera has a calibration table, so limits, poses and commands above it are in real magnification.
- Motion commands go to a camera one at a time; `stop()` goes ahead of them and drops any still queued; status and snapshot requests never wait for a move.

### 2.5 Tracker and session manager

One `Tracker` per camera runs the state machine of SPEC §3: `idle → acquiring → tracking ↔ out-of-range → lost → (home) idle`, plus `error`.

- A timer at `tickRate` (default 4 Hz) computes the aim and, when it has moved beyond a dead-band, sends a `moveAbsolute`. The tick does not wait for the move to finish and sends nothing new until it has. Slews longer than the driver's `maxStepDegrees` are sent in steps. Velocity control is in the driver interface but unused (SPEC §12).
- Handles dead zone, unreachable tilt, stale pose, lost target and the lost-to-home timeout, and publishes state changes.
- Calibration helper: given a camera pointed at a known mark (lat/lon), solves `panZeroOffset` from the current pan reading and own pose. The mast offset is entered by hand.

**Pictures** (`src/snapshots/`): `pictures` takes and tags one, `exif` writes the EXIF block, `details` builds its comment, `store` files them and enforces the limits. They live in `snapshots/` in the plugin's data directory.

**Video** (`src/video/recorder.ts`): one `VideoRecorder` per plugin, stepped every second by the session manager for each camera with the switch on. `step` starts an `ffmpeg` child (RTSP over TCP, video copied, audio to AAC, segment muxer of 600 s, fragmented mp4) when the camera responds to an alert, stops it with `q` on stdin 15 s after the alert is gone (SIGKILL after 5 s), and starts it again 30 s after an early exit. Files and accounts are in `videos/` in the data directory; a queue serialises changes on disk, the quota deletes the oldest finished recording first, and `reset` closes the accounts a crash left open. The driver gives the stream address (`streamUrl`, Dahua only); the login in it is scrubbed from every message.

**Loudhailer** (`src/audio/`): `talk.ts` plays G.711 A-law over the Dahua talk stream (RTSP over TCP with digest authentication, DHAV frames in `dhav.ts`, A-law in `alaw.ts`), a few frames ahead of real time; `phrases.ts` reads the shipped audio in `audio/`. The Dahua driver sets the speaker volume and calls it; the session manager keeps one phrase per camera playing.

**Spoken warnings** (`src/audio/speech.ts`): `composeSpeech` turns an alert and the target's bearing and range into fragment ids, `renderSpeech` joins their audio. The alert responder asks the session manager to announce once for each alert and level, unless the siren sounded; the manager plays it through the same speaker path as the loudhailer.

**Panorama mode** (session manager, `panoramaStep` and `panoramaRound`): at anchor and with a free camera it starts a background round that moves the camera with `moveAbsolute` (the tracker stays idle) and takes a picture per direction; the automatic marker `panorama` is how a user command or an alert ends it.

**Man overboard** (`src/alerts/mob-source.ts`, session manager `mobStep`): reads `notifications.mob` and picks the newest alarm; each opted-in camera gets a claim that aims at its position as an automatic session (`mob`), which the alert responder, follow closest, the lookout round and the album all respect. User commands pause the claim; clearing the alarm releases it.

**Passage album** (session manager, `albumStep`): runs in the poll with the other automatic modes; interval pictures are taken without moving the camera, a vessel picture is a short automatic session (`album`) that the user, an alert or a timeout ends. Which vessel was taken when is kept in memory, so a restart may take one again.

**Lookout round** (`src/tracker/lookout.ts`, and the session manager): `selectRound` is a pure function (range, reachability, alert order, at most N); the session manager keeps a round per camera, advances it on dwell, loss or timeout, and treats it like follow-closest for user commands and collision alerts.

**What is in view** (`src/geometry/view.ts`, `src/targets/waypoints.ts`): `cameraView` inverts the aim geometry to the bearing and depression of the picture's middle and its field of view; `inView` keeps the candidates inside it, left to right. Waypoints come from the server's resources API.

**Views** (`src/views/`): `geometry` computes the four directions from the mounting, `store` keeps saved views by name in `views.json` under the plugin's data directory. The session manager's `goToView` ends tracking and moves the camera to the pose.

**Picture caption** (`src/caption/`): `compose` turns a session into lines of text; `captions` writes them through the driver's `caption` member without making the control loop wait, and stores what the driver needs to undo them.

**Collision alerts** (`src/alerts/`): `alert-source` reads the notification tree; `alert-responder` decides, once a second, what each opted-in camera does and drives the session manager; `siren` gives every start its own end and retries the stop. The driver offers `hasSiren` and `siren` only where a camera model is known to have one.

### 2.6 API layer

- Signal K PUT handlers via `app.registerPutHandler` on `vessels.self` for `sensors.cameraTracker.<id>.track|stop|home` (SPEC §6.1).
- Plugin routes through `plugin.registerWithRouter` for `GET /cameras`, `/cameras/:id/session`, `/targets`, `POST /cameras/:id/calibrate-offset`, and a snapshot/MJPEG pass-through (see §5 for credentials).
- Deltas through `app.handleMessage` for `sensors.cameraTracker.<id>.*` (state, target, pan, tilt, zoom, bearing, range) and notifications for `lost` / `out-of-range` / `error`.

### 2.7 Webapp and Freeboard extension

- **Webapp** in `public/` (served by Signal K): plain HTML, CSS and ES modules with no build step. Camera list, picture from the snapshot proxy (about 1 fps; the camera's credentials stay on the server), target list, position entry, track/stop/home, manual moves, calibration. Pure helpers in `public/lib.js` are unit-tested.
- **Plotter extension** (`src/extension/plotter-extension.ts`, pages in `public/plotter/`), following the [Plotter Extensions API](https://github.com/SignalK/freeboard-sk/blob/master/docs/api/plotter-extensions-api.md) v1: a manifest registered as a `plotterExtensions` resource with a panel (the webapp itself, `index.html?panel`, which at that width takes its phone layout; Freeboard's sandbox blocks new windows, dialogs and downloads, so it drops the picture links and confirms with a second tap), a toolbar button, a "Point camera here" action on vessels and chart points, and a data overlay (field-of-view wedge, line, target ring) kept current by a background runtime. Only `panels.iframe` is required, so a host without overlays still gets the panel. The panel and the overlay runtime use a small bus client of their own (`bus.js`), tested against the reference host in `signalk-plotterext-bus`.

### 2.8 Config and persistence

Plugin config (JSON schema in `plugin.schema`) holds cameras, mounting, credentials and tuning values (SPEC §9). Runtime session state is kept in memory; "resume tracking" writes a small state file under the plugin data directory (`app.getDataDirPath()`).

## 3. Data Models

The types from SPEC §4 as TypeScript, in `src/types.ts`:

```ts
type Mounting = {
  height: number;
  offsetX: number;
  offsetY: number;
  panZero: number;
  panSign: 1 | -1;
  orientation: "upright" | "inverted";
};
type CameraConfig = {
  id: string;
  name: string;
  backend: "onvif" | "dahua";
  address: string;
  user: string;
  password: string;
  profile?: string;
  mounting: Mounting;
  homePreset?: string;
};
type Target = {
  kind: "ais" | "fused" | "position";
  id: string;
  lat: number;
  lon: number;
  cog?: number;
  sog?: number;
  length?: number;
  t: number;
  source: string;
};
type Aim = {
  pan: number;
  tilt: number;
  zoom: number;
  reachable: boolean;
  reason?: string;
};
type SessionState =
  "idle" | "acquiring" | "tracking" | "out-of-range" | "lost" | "error";
```

Units inside the plugin: SI (metres, radians) where Signal K uses them; camera-facing angles in degrees at the driver boundary only.

## 4. Technology Stack

| Item       | Choice                                                                | Why                                                                            |
| ---------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Language   | TypeScript, Node 22+                                                  | Signal K plugin standard; typed geometry                                       |
| Plugin API | `@signalk/server-api`                                                 | Put handlers, deltas, router, resource providers                               |
| Camera I/O | Node `fetch`/`http`                                                   | No heavy dependencies; own digest-auth and SOAP code for tight timeout control |
| XML        | small parser (`fast-xml-parser`) or regex on a fixed set of responses | ONVIF responses are few and regular                                            |
| Webapp     | Plain HTML and ES modules in `public/`                                | Small enough to need no framework or build                                     |
| Tests      | Vitest                                                                | Geometry and state machine are pure; drivers use recorded fixtures             |
| Packaging  | npm with OIDC trusted publishing                                      | Existing release workflow (plugin-release / npm-oidc-publish skills)           |

## 5. Integration Points

- **Signal K data model.** Reads `navigation.position|headingTrue|headingMagnetic|magneticVariation|courseOverGroundTrue|speedOverGround|attitude|rateOfTurn`, `design.airHeight`, `vessels.*`, `targets.*`. Writes the `sensors.cameraTracker.*` paths.
- **signalk-target-fusion.** Read-only consumer of `targets.<type>:<id>` and `sameAs`. Not a hard dependency.
- **signalk-onvif-camera.** May be installed alongside. The two plugins must not drive the same camera at once. This plugin only touches cameras in its own config and does not detect the other one; the README says so. The webapp's picture comes from the camera's snapshot, proxied by this plugin.
- **Freeboard-SK.** Through `plotterExtensions` and `signalk-plotterext-bus` (wire format `bus: plotterExt/1`, JSON-RPC 2.0).
- **Cameras.** ONVIF device/media/PTZ services; Dahua `cgi-bin` HTTP API with digest authentication.
- **Boat network.** The server and cameras share the boat network.

## 6. Security Considerations

- **Camera credentials** are plugin config and are stored by Signal K in plain JSON in its config directory. They are never logged, never published as deltas, and never returned by the REST API (it returns `hasPassword: true`). Use a dedicated camera account with PTZ rights, not the admin account, where the camera allows it.
- **API access** relies on Signal K's own authentication: the PUT handlers and plugin routes require an authenticated user when server security is on. Control (track/stop/home) needs write permission; reading state needs read.
- **Input validation.** All PUT and route inputs are validated (targets, ids, ranges); position commands are clamped to the camera's reported limits before being sent.
- **Failure safety.** `stop()` is sent on plugin stop, on any driver error in motion, and when a session ends. A dead-man timer stops motion if the control loop stalls.
- **Trust boundary.** Camera responses are parsed defensively (bounded sizes, timeouts); the plugin is the only thing talking to the cameras.
- **Remote boat.** The plugin only controls its configured cameras; it never modifies server, network or firewall settings.

## 7. File Structure

```
signalk-camera-tracker/
├── SPEC.md, ARCHITECTURE.md, README.md
├── src/
│   ├── index.ts              # plugin entry: start/stop, PUT handlers, wiring
│   ├── config.ts, types.ts, signalk.ts
│   ├── pose/pose-source.ts
│   ├── targets/target-source.ts
│   ├── alerts/               # collision alerts: source, responder, siren
│   ├── caption/              # text written onto the camera's picture
│   ├── snapshots/            # saved pictures: EXIF, details, store
│   ├── video/                # recorder: ffmpeg per camera during an alert, quota
│   ├── views/                # ahead/astern/port/starboard and saved views
│   ├── geometry/             # pure: angles, earth, aim, calibration
│   ├── camera/               # driver interface, dahua, onvif, digest auth,
│   │                         # SOAP, factory, zoom calibration
│   ├── tracker/              # tracker (state machine, control loop), session manager
│   ├── api/                  # request validation, routes, deltas
│   └── extension/plotter-extension.ts   # manifest and resource provider
├── public/                   # webapp and Freeboard pages (served as is)
├── test/                     # mirrors src/; fixtures/, helpers/, hardware/
├── scripts/                  # camera measurement scripts
└── docs/plans/               # per-milestone plans
```

## 8. Deployment

- Installed from the Signal K app store / `npm install signalk-camera-tracker` into the server's config directory; requires Node 22+ and Signal K server 2.x.
- Needs network access from the server to each camera (ONVIF port 80, Dahua port 80 for the HTTP API, RTSP 554 for video).
- No external services. Runtime data (resume state) under the plugin data directory.
- Development and testing against a real boat server is read-only unless explicitly agreed.

## 9. Future Considerations

- Multiple targets per camera (alternate or sweep) and priority by CPA/TCPA from `collision-alerts` data.
- The camera's own video auto-tracking as a fallback, and camera-side analytics events.
- Snapshots or recording on alarms, tagged with the target's identity and position.
- Target ranging from the focus position (SPEC §10.2) and a horizon overlay on the video.
- Stabilisation: feed forward from the boat's rate of turn and attitude rate to smooth tracking when the IMU rate is low.
- Other camera backends behind the same `CameraDriver` interface (Hikvision ISAPI, Axis VAPIX) if a camera's ONVIF support is poor.
