# Signal K Camera Tracker Specification

> DRAFT 2 — brainstorm of 2026-12-06. Name decided: `signalk-camera-tracker`.

## 1. Introduction

### 1.1 Purpose

A Signal K server plugin that keeps one or more boat-mounted ONVIF pan-tilt-zoom (PTZ) cameras pointed at a chosen target: an AIS vessel, a radar/MARPA target, or an arbitrary position picked on the chart. The camera follows the target while the own boat moves, turns, rolls and pitches. A Freeboard-SK chart overlay shows each camera's field of view and the tracked target, and lets the user pick targets and start or stop tracking.

### 1.2 Background

- Existing plugins cover parts of this but not the whole (checked on npm, 2026-12-06):
  - `signalk-onvif-camera` (MIT): ONVIF discovery, PTZ webapp and a PUT API. Continuous moves only.
  - `signalk-onvif-followme` (Apache-2.0): steers a _shore-mounted_ camera to follow _own_ vessel inside chart zones, using calibration against waypoints. Fixed mount, one tracked subject.
  - `signalk-target-fusion` (Apache-2.0): links radar/camera targets (`targets.<type>:<id>`) to AIS vessels with `sameAs`, so each boat appears once.
- Nothing existing tracks _another_ vessel from a _moving_ boat-mounted camera or compensates for own heading and attitude.
- Reference camera: Dahua DH-SD3C405DB-GNY-A-PV, tested over ONVIF on 2026-12-06: absolute move, continuous move, presets and the speed argument work. ONVIF `GetStatus` appeared to return the _commanded_ position while moving, and the SOAP server stalled under polling during motion (11 timeouts, calls up to 7.6 s). The native Dahua HTTP API gave true position feedback.

### 1.3 Terminology

- **Target**: the thing being tracked. Kinds: AIS vessel, fused target (radar/MARPA, possibly linked to AIS), fixed position.
- **Camera**: one configured ONVIF PTZ device with a mounting definition.
- **Mounting**: where the camera sits in the boat frame (offset from the GPS antenna, height above water, pan-zero heading offset relative to the bow).
- **Track session**: one camera bound to one target and a state (see §3).
- **Aim**: the commanded pan, tilt and zoom for one control tick.
- **Pan dead zone**: the pan range the camera cannot reach (the Dahua SD3C405DB stops at 355°, so about 5° behind the camera).

## 2. Domain Rules

- **Reference frames.** Bearing and range to the target come from own position and target position. The camera pan angle is the target's true bearing minus own true heading minus the camera's pan-zero offset, wrapped to the camera's pan range. Tilt is the depression angle below the horizon from camera height and range, corrected for own roll and pitch and for the camera's pan angle relative to the bow.
- **Camera feedback.** A tracking loop needs real position feedback. The camera backend must say whether it provides it; without it the loop runs open-loop from the commanded position.
- **Camera limits.** Pan range, tilt range and speed come from the camera, not from constants in the plugin. The Dahua reference unit has pan 0-355°, tilt -15° to 90°, about 29°/s pan, about 20°/s tilt (slower when both axes move).
- **Staleness.** AIS reports are minutes old and are extrapolated from COG/SOG to the aim time. Radar targets update faster. A target not updated for longer than a configurable timeout counts as lost.
- **Own motion.** Heading is required. Roll and pitch are used when available.
- **Safety of the camera.** Moves never exceed the camera's reported limits, and the plugin stops motion on shutdown, on target loss and when disabled.

## 3. State / Lifecycle Model

### 3.1 State Definitions (per track session)

- `idle`: no target selected.
- `acquiring`: target selected, camera slewing to the first aim.
- `tracking`: camera following within tolerance.
- `out-of-range`: target not reachable (pan dead zone, beyond tilt limits, no position fix); camera is held at the nearest reachable pose.
- `lost`: no valid target position for longer than the timeout.
- `error`: camera unreachable or commands failing.

### 3.2 Transitions

- `idle → acquiring` on user select or API call.
- `acquiring → tracking` when the camera is within tolerance of the aim.
- `tracking ↔ out-of-range` as reachability changes; auto-resume when reachable again.
- `tracking/out-of-range → lost` after the target timeout; after a further configurable timeout the camera is released to its home preset (default: the camera's configured home preset) and the session returns to `idle`.
- any state `→ error` on camera failure; `error → previous state` after a successful reconnect.
- any state `→ idle` on user stop, camera disable or plugin stop.

### 3.3 Following the closest vessel

A per-camera switch (Plugin Config and webapp, saved to the same setting). The camera follows the nearest listed candidate, changing only after 10 s and for one at least 20% closer, or when the followed one disappears. A user command pauses it until switched on again or restarted; a resumed target also pauses it. Switching it off stops the camera. Collision alerts take priority.

### 3.3a Lookout round

A per-camera switch (Plugin Config and webapp), not together with following the closest vessel: switching one on switches the other off. The camera visits the vessels within the lookout range (5556 m, 3 nm) that it can turn to, at most eight, each once per round and for ten seconds counted from arrival. Vessels with a collision alert come first, the more serious and the sooner first; the rest nearest first. The list is made at the start of each round, not during one; a vessel that is lost or cannot be reached within 30 s is skipped at once. With nobody to look at the camera goes home, once, and looks again every second. A user command pauses the round until it is switched on again or **Next vessel** is pressed; a collision alert or the alert response takes over and the round starts afresh afterwards. Settings: range, seconds on each vessel and vessels per round.

### 3.4 Collision alerts

A camera that responds to alerts starts a session on the alerting vessel, marked as automatic. The most urgent alert wins (level, then time to closest approach); alerts of the same level are not swapped. 30 s after it clears, the camera returns to the user's earlier target, or else goes home. A user command wins over all alerts raised at that moment, until they clear or rise. Automatic sessions are not remembered across restarts. Details: `docs/plans/m13-collision-alerts.md`.

### 3.5 Picture caption

While a camera with the caption switched on is acquiring, tracking, out of range or lost, its picture shows that state and the target's name and MMSI; during a collision alert, state, name, range, true bearing, speed, CPA and TCPA, in a larger font where the camera allows. Otherwise it shows nothing. The webapp's state label over the video is hidden while the caption carries the state. Written at most every 2 s, removed when tracking ends and on plugin stop, and a caption left over from a crash is removed at the next start.

### 3.6 Pictures

A picture is taken on request, or for a collision alert when the camera reaches the vessel and 30 s later (per camera, off). It is one JPEG with EXIF, including the lens where the model's datasheet is known; the EXIF comment holds, as ASCII JSON, the reason, camera pose, range and bearing, own `navigation` values and the target's details, shortened if it would not fit. The oldest are deleted beyond the size and age limits (2 GB, 90 days), except kept ones; nothing is saved with less than 500 MB free.

### 3.7 Views

The Manual tab offers **Ahead**, **Starboard**, **Astern** and **Port**: each points the camera in that direction from the boat's bow, at the widest zoom and angled down (per camera "view down angle", 20°, 0 to 90). They follow from the mounting alone (pan zero and direction, upright or inverted) and need no heading. A direction inside the camera's dead zone is shown disabled. **Saved views** (up to 20 per camera, names of 1 to 40 characters) keep a pan, tilt and zoom under a name; they are stored by the plugin, not as camera presets. Choosing a view ends tracking and counts as a command of the user. Saving and deleting need an administrator login; going to a view needs write access.

### 3.8 What is in view

Whatever way the camera got there, the Targets tab lists the vessels, radar targets and waypoints inside its picture from left to right, each with its range, bearing and place across the picture (0 to 1); tapping one tracks it. The middle of the picture is worked out from the camera's pan, tilt and zoom, the mounting, and own heading, roll and pitch, as the inverse of the aiming calculation. A place counts as in view when it is within half the horizontal field of view (plus 2°) and half the vertical one (plus 3°, from the camera's height and the range, taking targets at the waterline); the picture is taken as 16 by 9. It cannot know about a headland or a boat in the way.

### 3.15 Video of a collision alert

A per-camera switch (Plugin Config, off by default) that needs collision-alert tracking, a camera whose stream the plugin can open (Dahua) and `ffmpeg` on the computer. From the moment the camera responds to a collision alert until 15 s after it lets go of it, the camera's main stream is copied (no re-encoding; video as it is, the camera's sound converted to AAC) into files of ten minutes each, `videos/<UTC date>/<UTC time>-<camera>-<number>.mp4` in the plugin's data directory, next to an account of the recording in `<UTC time>-<camera>.json`: start and end, camera, alert level, target, CPA, TCPA and own position at the start. The camera holds its target for 30 s after an alert clears, so a recording ends about 45 s after the alert itself; an alert that returns inside the 15 s continues the same recording. Files are fragmented mp4, so one cut short by a crash or a power loss still plays; at the next start its account is closed. Nothing runs before an alert (no pre-roll). The camera's caption (§3.5) is part of its video, so a recording shows the state, name, range, bearing, speed, CPA and TCPA throughout.

All videos together are kept to a limit (default 5 GB, 0.1 to 500): the oldest recordings are deleted first, never one that is running, separate from the limit of the pictures. If ffmpeg is missing, cannot reach the stream or stops, the problem is reported once, shown in the plugin status, and ffmpeg is started again every 30 s while the alert lasts; tracking is never held up. The state of a camera that records carries `recording`, and the webapp says "(recording video)". Routes: `GET /videos?before=` (newest first), `GET /videos/<date>/<file>` (plays or downloads, with ranges) and `POST /videos/<date>/<recording>/delete` (not while it runs). The Pictures tab lists them with a download for each file; it plays one in the page where the browser can play HEVC. The stream address holds the camera's login and is on ffmpeg's command line, so other users of the same computer can see it in the process list; it is taken out of every message and log line. The sound of the camera's microphone is recorded.

### 3.14 Track with all cameras

`POST /track-all` (same body as `/cameras/:id/track`) points every camera at the same target, and the webapp has a box "Point every camera at the target I choose" (shown with two or more cameras) that sends the target choices there. Each camera is handled for itself: one that can turn to the target tracks it; one that cannot (pan dead zone, tilt limits) is `out-of-range`, **waits** where it is and picks the target up by itself when it can, as with a single camera; one that fails does not hold up the others. The answer lists `tracking`, `waiting` or `failed` per camera, with a reason, and the webapp says "2 of 3 cameras tracking". It takes cameras from what they were doing, like a single track. If no camera can reach the target they all wait and the answer says so. There is no automatic choice of a primary camera.

### 3.13 Panorama mode

A per-camera switch (Plugin Config, off by default). At anchor (`navigation.state` is `anchored`, or an anchor alarm has set `navigation.anchor.position`) and with the camera idle, it photographs the same **true bearings** every 60 minutes (the first round at once), every 60 degrees from north by default, at the widest zoom with the horizon level, so the pictures stay comparable while the boat swings. The pan follows the current heading for each direction; directions the camera cannot turn to are skipped. It goes home afterwards. It never takes a camera that has a session of the user, a collision alert, a man-overboard alarm, the lookout round or follow closest, and gives way if the user or an alert takes it during a round. By night (`environment.mode` is `night`) the per-camera **night** setting decides: `off` takes no pictures (the default), `camera` goes on and leaves it to the camera's own night mode and infrared; the plugin changes no camera setting. The heading is read again after each move: if the boat swung more than 2 degrees while the camera turned, it aims again (up to three times), so each picture is at its true bearing. A **Panorama** button next to Take picture (`POST /cameras/:id/panorama`) starts one round at once, whatever the switch, the anchor or the night; it needs a free camera (409 otherwise), and the next timed round is an interval later. The pictures have the reason "panorama 060" and fill the usual picture store; there is no comparison or movement detection.

### 3.12 Man overboard

A per-camera switch (Plugin Config, off by default). When a man-overboard alarm is raised (`notifications.mob.<id>` with the position of the boat at the time, as the Signal K server 2.38 raises it, or a plain `notifications.mob`; without a position the own position at the moment the plugin first sees the alarm) every camera that has it on aims at that position and holds it, at a fixed moderate zoom, while the boat manoeuvres. The position is fixed: current and wind are not estimated. It does not find the person. Order of claims on a camera: man overboard, then collision alert, then lookout round or follow closest, then the passage album; the earlier session of the user is resumed when the alarm clears, otherwise the camera goes home. The newest alarm wins. A command of the user (stop, home, move, choose a target) takes the camera and the webapp offers **Back to MOB** while the alarm lasts. With spoken warnings on, the alarm is said once ("man overboard, starboard beam, five hundred metres"), also in the quiet hours; with pictures on alerts, one is taken on arrival and one 30 s later. Cameras with a white light get a **Light on/off** button during the alarm; the light is never switched on automatically and is switched off when the alarm clears, on stop and on a new target.

### 3.11 Passage album

A per-camera switch (Plugin Config, off by default) that fills the picture store, like the other pictures, with a record of a passage. While the boat is under way (speed over ground above 1.5 knots) it takes a picture of whatever the camera shows every 15 minutes, the first one at once. It also takes one of each AIS vessel or radar target that comes within 500 m, once per vessel in 12 hours: a camera that is idle aims at it, waits until it has arrived (30 s at most), takes the picture and goes home; a camera that follows the closest vessel takes the one it is looking at. It never moves a camera that has a session of the user, a collision alert or the lookout round, and gives way if the user or an alert takes the camera while it aims. Nothing is taken while `environment.mode` is `night`. All four numbers are settings (an interval or range of 0 turns that part off). The pictures carry the reasons "passage interval" and "passage vessel"; the Pictures tab groups them by day. No video is made.

### 3.10 Spoken warnings

A per-camera switch (Plugin Config, off by default) that needs collision-alert tracking and a speaker. For each collision alert the camera responds to it says one sentence through its speaker, once for each alert and level (a more serious level is said again, a less serious one is not): the level ("attention", "collision warning", "collision alarm"), what it is ("vessel", or "target" for radar), where, as the sector relative to the bow (ahead, starboard bow, starboard beam, starboard quarter, astern, port quarter, port beam, port bow), and how far, in metres to 10 m under 200 and to 50 m below a kilometre, otherwise in nautical miles to a tenth. Where the vessel's place is unknown only the level and what it is are said. The sentence is put together from short recorded fragments. Acknowledging the alert stops it. Where the siren sounds for the same alert the siren wins and nothing is said. A phrase of the loudhailer is cut short by a warning. Quiet hours (two hours of the day in local time, none when equal) silence all spoken warnings.

### 3.9 Loudhailer

A per-camera switch (Plugin Config, off by default) puts buttons for ten recorded English phrases in the webapp's Loudhailer tab, for cameras with a speaker (Dahua, known models). The phrases are worded after the IMO Standard Marine Communication Phrases, for example "WARNING. Keep clear of this vessel." They are rendered with a speech synthesiser at build time and shipped as audio; nothing is synthesised at run time. A phrase is sent over the camera's talk stream at the volume set for the camera (1 to 100, default 30), which the plugin sets on the camera first. One phrase plays at a time per camera, with a pause of a second after it; **Stop** ends it. Needs read-write access.

## 4. Data Model

- **Camera config**: id, name, ONVIF address, credentials reference, profile token, mounting {antenna offsets x/y (m), height above waterline (m), pan-zero offset (deg), pan direction sign}, limits (read from camera or overridden), home preset token.
- **Target**: {kind, id (MMSI or `targets.<type>:<id>`), position, COG, SOG, length (if known), timestamp, source}. For fused targets the AIS vessel linked through `sameAs` is preferred as the identity, and the freshest source supplies position.
- **Track session**: {cameraId, target, state, lastAim, lastError, startedAt}.
- **Aim**: {pan, tilt, zoom, speed hints, reason}.

## 5. Sources / Inputs

- Own position, heading (true or magnetic with variation), COG/SOG, `navigation.attitude` (roll, pitch) from Signal K.
- AIS vessels: `vessels.*` contexts.
- Fused sensor targets: `targets.<type>:<id>` contexts, each with `navigation.position` (timestamp, `$source`), `courseOverGroundTrue`, `speedOverGround`, optional `mmsi`, and a `sameAs` leaf whose value is e.g. `vessels.urn:mrn:imo:mmsi:244060000` (format read from signalk-target-fusion 0.3.1). A null position means the sensor lost the track. The plugin reads, but does not require, that plugin. AIS length comes from `design.length.value.overall`.
- Manual position: a point from the chart (lat/lon) or a waypoint (the client sends the waypoint's position and name).
- Collision alerts: `notifications.navigation.closestApproach.<target id>` on own ship, raised by another plugin; the plugin computes no CPA itself.
- Camera: ONVIF over HTTP (device, media, PTZ services), WS-Security UsernameToken digest; or the Dahua native HTTP API (digest auth, `ptz.cgi`) where the backend is selected.
- When an input disappears: stale target → `lost` handling above; missing attitude → pan/tilt corrected for heading only; missing heading → tracking stops with an error status.

## 6. API Specification

### 6.1 Public methods

Signal K PUT handlers on `vessels.self` (names provisional):

- `sensors.cameraTracker.<cameraId>.track` — value `{ "target": { "kind": "ais"|"fused"|"position", "id": "...", "position": {...} }, "zoom": "auto"|<0..1> }`.
- `sensors.cameraTracker.<cameraId>.stop`
- `sensors.cameraTracker.<cameraId>.home`
- Plugin REST routes under `/plugins/signalk-camera-tracker/`: `GET /cameras`, `GET /cameras/:id/session`, `GET /cameras/:id/loudhailer`, `POST /cameras/:id/speak {phrase}`, `POST /cameras/:id/speak/stop`, `GET /targets` (candidates, with speed over ground where reported), `GET /cameras/:id/snapshot`, `GET /videos`, `GET /videos/:date/:name`, `POST /videos/:date/:name/delete`, `GET /cameras/:id/zoom`, `POST /cameras/:id/track|stop|home|move|zoom|follow-closest`, `POST /cameras/:id/recalibrate|calibrate-offset` (admin only). A zoom set by hand holds for every target until automatic zoom is switched back on. While recalibrating, tracking waits and manual moves are refused. A manual `move` stops by itself after 1.5 s unless renewed. Reading needs read access and control needs write access, on servers that support per-route access levels; older servers keep all of them admin-only.

### 6.2 Events / Streaming

- Signal K deltas: `sensors.cameraTracker.<cameraId>.state`, `.targetId`, `.pan`, `.tilt`, `.zoom`, `.bearing`, `.range`, `.collisionAlert`. Angles are radians; pan and tilt are the commanded aim in the camera's own frame; zoom is optical magnification. Values that do not apply are `null`.
- Notifications on `error`, `lost` and `out-of-range` using Signal K notifications.

## 7. User Interface

- **Webapp** (plugin-served): camera list, live video, target picker (AIS list, fused list, waypoints, typed position), track/stop/home, state and aim readout, mounting calibration. Picking on the chart is in the Freeboard overlay; settings are in Plugin Config.
- **Freeboard-SK overlay**: through the Signal K plotter-extension mechanism (`plotterExtensions`, message bus `signalk-plotterext-bus`) — camera field-of-view cone, tracked-target highlight, line from the camera to the target, and track/stop controls. Exact mechanism to be confirmed (see §13).
- Works on a touch MFD: 48 px controls, Chromium 69 as the browser floor.
- Look and behaviour follow the BoatHacks `signalk-visuals` guideline: dark in day and night (`environment.mode`), state colour on panels, never green for stale or missing data.

## 8. Persistence

- Camera configs and mounting calibration persist in plugin config (survive restarts).
- Active track sessions are restored after a restart only if the user enabled "resume tracking".
- Camera passwords are stored in plugin config, not in code or in published deltas.

## 9. Configuration

Per camera: in use (default yes), backend (`onvif` | `dahua`), address, user, password, profile (ONVIF), mounting (x/y offsets, height, pan-zero offset, pan sign), home preset, backend options.
Global settings and their defaults (agreed 2026-12-07; all adjustable):

| Setting                       | Default                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------- |
| Control tick rate             | 4 Hz                                                                                          |
| Camera height                 | `design.airHeight` from Signal K, overridable per camera                                      |
| Target stale timeout          | AIS 10 min (positions dead-reckoned from COG/SOG), fused targets 10 s, manual positions never |
| Lost-to-home timeout          | 60 s, to the camera's configured home preset (preset 3 on the reference Dahua)                |
| Tracking dead-band            | 10% of the current horizontal field of view, minimum 0.3°                                     |
| Default target size           | 10 m, used when AIS length is unknown                                                         |
| Zoom fill fraction            | 30% of frame width                                                                            |
| Maximum slew speed            | 60% of the camera's maximum                                                                   |
| Heading stale after           | 5 s; tracking stops with an error                                                             |
| Attitude stale after          | 3 s; roll/pitch correction is dropped and the state reports it                                |
| Resume tracking after restart | off                                                                                           |
| Target list range             | 20 km; farther targets are not offered, but can still be tracked through the API              |

Per camera "caption" (off) writes the caption of §3.5. Per camera "view down angle" (20°) is the tilt of the view buttons of §3.7.

Collision alerts (off until switched on): per camera "track", "siren" and "record video" (§3.15); a global limit for all videos (5 GB); globally the lowest level that triggers (`alarm`) and the siren duration (3 s, 1 to 10 s).

The dead-band and zoom fill fraction are the least certain and should be tuned against real video.

## 10. MVP Scope

### 10.1 MVP Features

- Several PTZ cameras, each with its own mounting, through an ONVIF backend and a Dahua native backend (selected per camera).
- Track AIS vessels, fused targets (`targets.*`) and manual positions, with extrapolation of target position.
- Pan, tilt and zoom computed from heading, roll/pitch, range and target size (AIS length or a default).
- Pan dead zone and target-lost handling with a configurable release to a home preset.
- Webapp and a Freeboard-SK overlay (FOV cone, target marker, controls).
- Mounting calibration by pointing the camera at a known mark (solves the pan-zero offset; the mast's offset from the GPS antenna is entered by hand).
- Reading the position and state through Signal K deltas.

### 10.2 Post-MVP / Deferred

- Several simultaneous targets per camera (e.g. the camera alternating between targets).
- Camera video analytics (the camera's own auto-tracking) as a fallback.
- Video recording on events other than collision alerts, and a short buffer before the alert.
- Focus-based range estimates.
- Horizon overlay on the video.

## 11. References

- ONVIF Core and PTZ service specifications (to be cited by version when implemented).
- `signalk-onvif-followme` (Apache-2.0), `signalk-onvif-camera` (MIT), `signalk-target-fusion` (Apache-2.0), `signalk-plotterext-bus`.
- Signal K specification: vessel contexts, `navigation.attitude`, PUT requests, notifications.
- Reference measurements of the Dahua camera (limits, speeds, ONVIF mapping): see the ONVIF mapping in §12.

## 12. Design Decisions

- **New plugin, reusing ideas, not code.** followme's calibration and zone logic assume a fixed shore mount and own-vessel subject; replacing them is closer to a rewrite. We read its ONVIF handling and follow-loop for ideas only. (Both are Apache-2.0, so reuse is possible later if wanted.)
- **Two camera backends in the MVP.** ONVIF is the generic interface and works for any ONVIF PTZ camera (verified on the reference camera), but on the Dahua it gave no real position feedback and stalled during moves. A Dahua native backend gives true feedback. Both implement one internal camera-driver interface (move, stop, goto preset, read pose, report capabilities and feedback quality).
- **ONVIF position mapping is configured per camera.** ONVIF's generic position space is -1..1 with no degrees, so each end's angle is a camera setting (defaults: pan -180..180, tilt -90..90, no zoom). Reference camera: pan 355 to 0, tilt 90 to -15, zoom 0 to 5 (it reports ONVIF zoom 0.2 at 1x; seen at that one point only) (ONVIF x = 1 − 2·pan/355, y = 1 − 2·(tilt+15)/105).
- **The ONVIF backend never claims true feedback.** It reports the commanded position and estimates arrival from the distance; the reference camera's `GetStatus` is not usable during a move, and detecting which cameras are better is not worth the polling it would take.
- The maximum slew speed setting applies to ONVIF absolute moves; the Dahua's `PositionABS` has no speed argument.
- **Target selection through fused targets**: reading `targets.*` and `sameAs` avoids tracking the same boat twice and lets radar/MARPA targets without AIS be tracked.
- **Absolute moves, not velocity control, drive tracking.** On the reference Dahua an absolute move blocks until it is done and cannot be aborted (continuous moves can), but tracking steps are small and finish within a second and need no velocity controller. Large slews are split into 30° steps so a stop takes effect within about 2 s. Measurements: `docs/plans/m6-control-measurements.md`.
- **Zoom calibration is a per-camera table in Plugin Config** (reported zoom, measured magnification). The reference camera's reading overstates the magnification (3.95 reported is about 2.9), which would make the field of view the plugin assumes too narrow. The table is applied between the driver and everything else, so it works for both backends; empty means trust the camera. There is no automatic measurement.
- **Several cameras, one target each** for the MVP: keeps the control loop simple.

## 13. Open Questions

- Mounting detail: where the camera sits relative to the GPS antenna, its pan-zero direction, and whether it is upright or inverted. Height defaults to `design.airHeight`, overridable per camera. Mounting calibration must work at any pan offset.
- Aiming precision from 15 m: the horizon dip is about 0.11° and a target 1 km away is about 0.86° below horizontal, 5 km about 0.17°. Tilt resolution and boat roll/pitch therefore matter, and the 0.7-1 Hz attitude rate (above) limits how well pitch and roll can be corrected on a mast that swings with them.
- Whether Freeboard-SK draws `overlays.data`/`overlays.image` layers (overlay support is unconfirmed).
- Whether heading and attitude are good enough for long zoom. Typical boat sensors update at about 0.3 to 1 Hz, which is slow for tracking at high zoom, so the plugin must interpolate and/or use rate of turn.
- Whether stepped absolute moves look smooth enough at high zoom on a moving mast, or velocity control is needed (§12). Needs real video at sea.
- Radar/MARPA targets: the fused-target path is untested with real `targets.*` data.
- Coexistence with other PTZ plugins such as `signalk-onvif-camera` (same camera driven by both) needs a rule.
- Repository hosting (local git repo for now; GitHub/BoatHacks later).
