# signalk-camera-tracker

A Signal K server plugin that keeps boat-mounted pan-tilt-zoom (PTZ) cameras pointed at a chosen target: an AIS vessel, a radar/MARPA target (through [signalk-target-fusion](https://github.com/dirkwa/signalk-target-fusion)) or a position on the chart. It compensates for the boat's heading, roll and pitch, and zooms to fit the target.

**Status: early development.** 0.1.x is on npm. The Dahua backend has been tried on a camera on a bench, with its speaker and white light; nothing has been tried on a mounted camera or at sea. Read the [user manual](USER_MANUAL.md) for how to use it.

![The web app tracking a vessel (demo data)](docs/screenshots/tracking.png)

## Install

From the Signal K **Appstore** (search for "Camera Tracker"), or in the server's data directory:

```sh
npm install signalk-camera-tracker
```

Then restart the server and enable the plugin under **Server → Plugin Config → Camera Tracker**.

## What you need

- Signal K server 2.x on Node 22 or later
- A PTZ camera on the same network: any ONVIF PTZ camera, or a Dahua with its HTTP API
- Own position and heading in Signal K (roll and pitch are used when present)
- The camera's height above water: `design.airHeight`, or a per-camera setting

## What it does

- Tracks one target per camera, for any number of cameras, or the same target on every camera at once (cameras that cannot turn to it wait)
- **Webapp** (Webapps → Camera Tracker): live picture, target list, what is in view, track / stop / home, view buttons (ahead, starboard, astern, port and your own), manual moves, live zoom, mounting calibration, PTZ recalibration (Dahua)
- **Freeboard-SK extension**: the webapp as a side panel (no picture downloads there), "Point camera here" on vessels and chart points, and a field-of-view overlay (needs a Freeboard-SK that supports [plotter extensions](https://github.com/SignalK/freeboard-sk/blob/master/docs/api/plotter-extensions-api.md)). Freeboard hides the extension's button until **Show Toolbars** (top right) is on.
- Returns to a home preset when the target stays lost
- Automatic behaviours, each off by default and switched on per camera: follow the closest vessel, a lookout round, collision alerts (with siren and spoken warnings), man overboard, passage album, panorama mode
- Loudhailer: recorded phrases through the camera's speaker (Dahua)
- Saved pictures with EXIF, and an optional caption on the camera's own picture

Which behaviour wins when several want the same camera, and every setting, are in the [user manual](USER_MANUAL.md).

The webapp and the Freeboard panel are written for Chromium 69 (Navico and B&G displays) and newer; they have not been tried on such a display.

## Setup

1. Add the camera under **Server → Plugin Config → Camera Tracker**: an id, the backend, the address and a camera account. Use an account with PTZ rights only, if the camera allows it. The password is stored in the plugin's configuration file in plain text.
2. Set the **mounting**: height, position relative to the GPS antenna, pan direction and orientation.
3. For an **ONVIF** camera, set the angles at each end of its position range. ONVIF does not report degrees; without this the camera is assumed to pan -180..180° and tilt -90..90°, and not to zoom. Measured on a Dahua DH-SD3C405DB used over ONVIF: pan 355 → 0, tilt 90 → -15, magnification at zoom 0 0.26, at full zoom 3.95. Those zoom figures are on the camera's own scale (not the lens's 5x), so the calibration table below applies to it as it stands.
4. Optional **zoom calibration**, also in Plugin Config, for a camera whose zoom reading is not the real magnification. Take snapshots of the same object at the widest setting and at a few zoom settings; for each, enter the zoom the camera reports and the object's size in pixels divided by its size at the widest setting. The widest field of view (default 60°) is a separate setting and matters just as much. Measured once, indoors, on a Dahua DH-SD3C405DB: field of view at widest about 74° (worked out from about 29° measured at full zoom; the datasheet says 95°), and reported → measured 1.30→1.15, 1.67→1.36, 2.03→1.59, 2.40→1.85, 2.77→2.09, 3.14→2.35, 3.51→2.60, 3.95→2.90.
5. Switch a camera off with **Camera in use** to keep its settings without the plugin touching it. If another plugin (for example `signalk-onvif-camera`) controls the same camera, use only one of the two at a time.
6. **Calibrate the mounting** in the webapp: move the camera by hand until a charted mark is centred, enter the mark's position, check, apply (administrator login).

## Following the closest vessel

With this switched on, the camera follows the nearest AIS vessel or radar target in the target list (within **List targets within this range**). It changes only to a vessel at least 20% closer, and after at least 10 s. Moored neighbours count like any other vessel. Stop, Home, a manual move or choosing a target pauses it until you switch it on again or the plugin restarts. A collision alert takes priority.

## Lookout round

With this switched on (per camera, not together with following the closest vessel), the camera visits the vessels around the boat in turn, so one camera keeps an eye on several. It takes the vessels within **Lookout round: vessels within this range** (3 nm), at most **vessels per round** (8) that the camera can turn to, with those that have a collision alert first and then nearest first, and stays on each for **seconds on each vessel** (10), counted from when the camera has arrived. Each vessel comes once per round; the list is made again at the start of the next round. With nobody around the camera goes home. **Next vessel** moves on at once. Like following the closest vessel, a command of yours pauses it until you switch it on again or press **Next vessel**, and a collision alert takes over.

## Loudhailer

Per camera, off by default (**Loudhailer** in Plugin Config): buttons in the webapp's Loudhailer tab play recorded phrases through the camera's speaker, for example "WARNING. Keep your distance." and "This situation is being recorded on video." Only Dahua cameras known to have a speaker. **Camera speaker volume** (1 to 100, default 30) is set on the camera before each phrase and is also the volume of its own warning sounds; a phrase from the masthead needs more than you would think. Routes: `GET /cameras/<id>/loudhailer`, `POST /cameras/<id>/speak {phrase}` and `POST /cameras/<id>/speak/stop`.

The phrases are in `audio/`, made with `scripts/generate-audio.sh` (espeak-ng and ffmpeg); to change the wording or the voice, edit `audio/phrases.json` and run it.

## Spoken warnings

Per camera, off by default (**Say collision alerts aloud**; needs **Track collision alerts** and a speaker): once for each alert and level the camera says a sentence such as "collision alarm, vessel, starboard beam, five hundred metres", at the **Camera speaker volume**. Acknowledging the alert in the collision-alert plugin stops it; where the siren is on it sounds instead. **No spoken warnings from this hour** and **until** set quiet hours (local time); this silences all spoken warnings, including alarms, so rely on the siren and the notifications then. The fragments are in `audio/fragments/`, made like the loudhailer phrases.

## All cameras on one target

With two or more cameras, tick **Point every camera at the target I choose** in the Targets tab, then choose a target as usual. Every camera that can turn to it follows it. A camera that cannot (the gap of its pan stop, tilt limits) waits and picks the target up by itself once it can; the message says how many cameras are tracking and which wait. Stop and Home work per camera.

## Panorama mode

Per camera, off by default (**Panorama mode**): at anchor, with the camera idle, a round of pictures at fixed compass bearings every **minutes between rounds** (60), every **degrees between the directions** (60) from north, so pictures taken before and after a windy night show the same directions even though the boat swung. Directions the camera cannot turn to are skipped, and the camera goes home after each round. **At night** decides what happens in the dark: `off` takes no pictures (the default); `camera` goes on and relies on the camera's own night mode and infrared, whose reach is not known, so try it first. The **Panorama** button next to Take picture starts one round at once, also with the switch off, away from the anchor and at night, if nothing else has the camera. It is not an anchor alarm and detects nothing: you compare the pictures yourself, in the Pictures tab, which groups them by day. Mind the picture storage limits, six pictures an hour is about 50 a night.

## Man overboard

Per camera, off by default (**Aim at a man-overboard alarm**): when a man-overboard alarm is raised (`notifications.mob`, for example from the Signal K server's MOB button) the camera aims at the position of the alarm, or at the own position when the alarm has none, and holds it while the boat manoeuvres, over everything else. **It does not find the person**: a head in the water is a few pixels at best, and the position does not drift with current and wind. It only helps someone to keep looking the right way. A command of yours takes the camera and a **Back to MOB** button returns to the alarm. With **Say collision alerts aloud** the alarm is said once, also in the quiet hours. Cameras with a white light get a **Light on** button; the light is never switched on by itself, and is switched off when the alarm clears.

## Passage album

Per camera, off by default (**Passage album**): while the boat is under way (faster than **under way means faster than**, 1.5 knots) a picture every **minutes between pictures** (15), and a picture of each vessel closer than **picture of each vessel closer than** (500 m), once per **each vessel once in** (12 hours). An idle camera aims at the vessel, takes the picture and goes home; a camera following the closest vessel just takes the one it is looking at. It never takes the camera from you, from a collision alert or from the lookout round, and takes nothing at night (`environment.mode` is `night`). Set an interval or range to 0 to leave that part out. The Pictures tab groups the pictures by day. The usual limits on picture storage apply, so a long passage drops the oldest unkept pictures.

## Video of a collision alert

Switch on **Record video of a collision alert** for a camera (needs tracking of collision alerts, a Dahua camera and `ffmpeg` installed on the server). From when the camera responds to an alert until 15 s after it lets go, the main stream is copied into files of ten minutes in `videos/` of the plugin's data directory, with the camera's sound. A caption written onto the picture is part of the video. **Most disk space for video** (default 5 GB) deletes the oldest recordings first. The Pictures tab lists them for download and playback; routes `GET /videos`, `GET /videos/<date>/<file>` and `POST /videos/<date>/<recording>/delete`. The camera's login is on ffmpeg's command line, visible to other users of the same computer.

## Pictures

**Take picture** saves what the camera sees on the Signal K server; **Save pictures of a collision alert** (per camera, off) takes one when the camera reaches the vessel and one 30 s later. The **Pictures** tab shows them, with keep, download and delete.

Each picture is a single JPEG with EXIF: time, own position, camera height, speed and course, the direction the camera looked, the target's position, bearing and distance, and the camera's make and model. For the reference Dahua it also records the lens (2.7-13.5 mm, f/1.6-3.0, from its datasheet) and the focal length at the zoom used, estimated between the two ends; the camera reports neither, and other models get no lens tags. Its EXIF comment is JSON with own navigation data and what Signal K knows about the target. Values that are not known are left out; exposure data is not available. **A picture you share takes your position and navigation data with it**, and some apps strip EXIF.

The oldest pictures are deleted beyond 2 GB or 90 days (both settings), except kept ones, and nothing is saved with less than 500 MB free. They are never uploaded anywhere.

## Caption on the picture

Switch on **Write a caption onto the picture** for a camera, and it shows what the camera is doing in its own video, so every stream and recording has it: the state (acquiring, tracking, out-of-range or lost), name and MMSI in a small font, or during a collision alert the state, name, range, true bearing, speed, CPA and TCPA in the camera's normal size. The webapp then drops its own state label from the picture; it keeps it when idle, on errors and for cameras without a caption. Distances are in metres below a nautical mile.

- **Dahua backend:** uses the camera's second custom title, and restores it afterwards. The camera has one font size for all its text, so the date and time shrink with the small caption.
- **ONVIF backend:** adds text overlays and removes them afterwards, in the camera's own font size. Some cameras keep the removed text stored; the reference Dahua also overwrites its channel name when driven this way, so use the Dahua backend for it.

## Collision alerts

The plugin does not work out collision risk itself. It acts on `notifications.navigation.closestApproach.*`, raised by another plugin such as [Collision Alerts](https://www.npmjs.com/package/@signalk/collision-alerts) (`@signalk/collision-alerts`).

Switch on **Track the vessel that raises a collision alert** for each camera that should respond. The alert takes over the camera, also from a target you chose. 30 seconds after it clears, the camera returns to that target, or else to its home preset. Stop, Home, a manual move or a new target win over every alert raised at that moment, until it clears or rises to a higher level.

**Sound the siren** is a second switch. It works only on camera models known to have a siren (so far the Dahua `DH-SD3C405DB-GNY-A-PV`, Dahua backend). **It is very loud**, even at low camera volume; it plays the sound selected on the camera, so choose a quieter file there if you need one. It sounds once per alert for the set time (default 3 s), and acknowledging or silencing the alert stops it. The plugin switches it off itself, but a camera that loses its connection while sounding may keep going.

## API

Signal K PUT on `vessels.self`:

```text
sensors.cameraTracker.<id>.track   { "target": { "kind": "ais", "id": "244060000" }, "zoom": "auto" }
sensors.cameraTracker.<id>.stop
sensors.cameraTracker.<id>.home
```

`kind` is `ais` (MMSI or vessel id), `fused` (a `targets.*` id) or `position` (`"position": { "latitude": …, "longitude": … }`). `zoom` is `"auto"` or 0 to 1.

Route for what is in view: `GET /cameras/<id>/in-view` (vessels, radar targets and waypoints, left to right, with `x` across the picture from 0 to 1).

Routes for views: `GET /cameras/<id>/views`, `POST /cameras/<id>/views/<name>/go` (`ahead`, `starboard`, `astern`, `port` or a saved name), and, for administrators, `POST /cameras/<id>/views {name}` and `POST .../views/<name>/delete`.

Routes for the automatic behaviours: `POST /track-all {target, zoom}` (the same target on every camera; answers with `tracking`, `waiting` or `failed` for each), `POST /cameras/<id>/panorama` (one panorama round), `POST /cameras/<id>/mob/resume`, `POST /cameras/<id>/light {on}` (only during a man-overboard alarm), `POST /cameras/<id>/follow-closest {enabled}`, `POST /cameras/<id>/lookout {enabled}` and `POST /cameras/<id>/lookout/next`.

Routes for pictures: `POST /cameras/<id>/pictures`, `GET /pictures[?before=<id>]`, `GET /pictures/<date>/<name>`, `POST .../keep {keep}`, `POST .../delete`.

Published paths: `sensors.cameraTracker.<id>.state | targetId | pan | tilt | zoom | bearing | range | collisionAlert | manOverboard` (angles in radians), and `notifications.sensors.cameraTracker.<id>` when a target is lost or out of reach or the camera fails.

REST routes are under `/plugins/signalk-camera-tracker/`, listed in [SPEC.md](SPEC.md) §6.1.

## Known limits

- No video stream in the webapp: it shows snapshots, about one a second. Video is recorded only during collision alerts, and only from Dahua cameras.
- Man overboard aims at a fixed position; it does not find the person and does not allow for drift.
- Speaker, siren and light are known to work on one Dahua model only.
- A Dahua move in flight cannot be interrupted, so long slews are made in 30° steps and a stop can take about 2 s.
- ONVIF position feedback is not used; arrival is estimated.
- Heading and attitude that update about once a second limit how steady a long zoom can be.
- Do not let another plugin drive the same camera at the same time.

## Development

```sh
npm install
npm test          # type-checks the tests, then runs Vitest
npm run build     # compiles TypeScript to dist/
npm run ci-lint   # ESLint and Prettier check
npm run format    # fix formatting and lint issues
```

Tests against a real camera run only with `CAMERA_HW=1` (see `test/hardware/`). Camera and Signal K credentials never go into the repository.

- [USER_MANUAL.md](USER_MANUAL.md): how to set it up and use it
- [SPEC.md](SPEC.md): what it does and why
- [ARCHITECTURE.md](ARCHITECTURE.md): how it is built
- [docs/plans/](docs/plans/README.md): milestones and implementation plans
- [IMPLEMENTATION_CHECKLIST.md](IMPLEMENTATION_CHECKLIST.md): the workflow for changes

## License

Apache-2.0
