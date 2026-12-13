# Camera Tracker: user manual

This manual is for the person on the boat. It explains how to set the plugin up, how to use the web app, and what the automatic behaviours do when several of them want the same camera. The [README](README.md) has the short version, the [SPEC](SPEC.md) the exact rules.

**Status.** The plugin is in early development. The Dahua backend has been tried on a camera on a bench, including its speaker and white light. Nothing has been tried on a mounted camera or at sea. Treat the camera as an extra pair of eyes, never as a safety system: it does not replace a lookout, and it does not raise or judge collision risk itself.

## 1. What it does

A pan-tilt-zoom (PTZ) camera on the boat keeps pointing at something you choose: an AIS vessel, a radar target, a waypoint or any position. As your boat moves, turns, rolls and pitches, the camera follows, and it zooms so the target fills a sensible part of the picture. With several cameras, each tracks on its own, or all of them can take the same target.

Around that there are optional automatic behaviours: follow the closest vessel, a lookout round, reacting to collision alerts, aiming at a man-overboard alarm, a passage album and panorama pictures at anchor. All of them are **off until you switch them on**, camera by camera.

## 2. What you need

- Signal K server 2.x on Node 22 or later.
- A PTZ camera on the boat network: any ONVIF PTZ camera, or a Dahua camera with its HTTP interface. The speaker, siren and white light need a Dahua model known to have them (so far the DH-SD3C405DB-GNY-A-PV).
- Your own position and heading in Signal K. Roll and pitch are used when present; without them the camera tracks less accurately and the web app says so.
- The camera's height above the water: `design.airHeight` in Signal K, or a value you set for each camera.

## 3. Installing

In the Signal K admin interface open **Appstore**, search for "Camera Tracker" and install it. Or, in the server's data directory:

```sh
npm install signalk-camera-tracker
```

Restart the server, then enable the plugin under **Server → Plugin Config → Camera Tracker**.

## 4. Setting up a camera

Open **Server → Plugin Config → Camera Tracker** and add a camera under **Cameras**.

1. **Camera id** (letters, digits, dashes), **display name**, **backend** (Dahua or ONVIF), **IP address or host name**, and a camera **user** and **password**. Give the plugin an account with PTZ rights only, if the camera lets you. The password is stored in the plugin's configuration file in plain text.
2. **Mounting**: height above the waterline (empty means `design.airHeight`), how far forward of and to starboard of the GPS antenna the camera is, the **camera pan angle that points at the bow**, the pan direction, and whether the camera is upright or hanging upside down.
3. **ONVIF cameras only**: the angles at both ends of the camera's position range. ONVIF does not report degrees. Without this the plugin assumes pan −180 to 180° and tilt −90 to 90°, and no zoom.
4. **Zoom calibration** (optional): for a camera whose zoom reading is not the real magnification. Photograph the same object at the widest setting and at a few zoom settings. For each, enter the zoom the camera reports and the object's size in pixels divided by its size at the widest setting. The **horizontal field of view at widest zoom** (default 60°) matters just as much.
5. **Camera in use** switches the plugin off for this camera while keeping the settings. Never let another plugin (for example `signalk-onvif-camera`) drive the same camera at the same time.
6. Save, then calibrate the mounting (section 5.9). A few degrees of error in "the pan angle that points at the bow" matters a lot at long range.

The plugin's global settings, such as how stale AIS data may be, the dead-band and the quiet hours, are listed in section 9.

## 5. The web app

Open **Webapps → Camera Tracker**. If you are only allowed to look, the app says it is view-only and gives a login link; the controls appear after you log in with write access.

The top bar shows the clock, whether the server is online, and how old the data is. At night (`environment.mode` is `night`) the app uses a dark theme. If the data stops, the app greys out and counts down to the next try instead of showing old values as if they were current.

With more than one camera, a **camera selector** appears above the picture.

### 5.1 The picture and the readout

- **Live video** shows or hides the picture. Without it the app does not fetch snapshots, which saves the link. The picture is a snapshot about once a second, not a video stream.
- Over the picture a small label gives the state: **acquiring** (turning towards the target), **tracking**, **out-of-range** (the camera cannot turn to the target now), **lost** (no recent data on the target), **error** or **offline**. During a collision alert the label turns red and says so.
- The readout shows the **target**, its **bearing** (true) and **range**, and the camera's **pan / tilt / zoom**.

### 5.2 The buttons under the readout

- **Stop**: the camera stops and stays where it is. It takes the camera back from every automatic behaviour.
- **Home**: the camera goes to its home preset. Same rule.
- **Take picture**: saves what the camera sees (section 7).
- **Panorama**: one round of pictures at fixed compass bearings, now (section 6.8).
- **Auto zoom** and the zoom slider: with auto zoom on, the camera chooses the zoom to fit the target. Untick it and the slider zooms as you move it; the scale shows magnification.

When a man-overboard alarm is active, a red banner appears, a **Back to MOB** button appears if you have taken the camera, and a **Light on / Light off** button appears for cameras with a white light (section 6.6).

### 5.3 Targets tab

- **Always follow the closest vessel**: section 6.1.
- **Lookout round: visit the vessels nearby in turn**: section 6.2. A **Next vessel** button appears while it runs.
- **Point every camera at the target I choose** (with two or more cameras): the next target you pick goes to every camera, section 6.7.
- **In view**: the vessels and waypoints that are inside the camera's picture now, listed left to right as in the picture. It cannot tell what is hidden behind a headland.
- **All targets**: every AIS vessel and radar target within the **List targets within this range** setting, with range, bearing and speed. Tap one to track it.

### 5.4 Waypoints tab

The waypoints from the server's resources. Tap one to aim at it.

### 5.5 Position tab

Type a latitude and longitude in decimal degrees and press **Track position**. The camera keeps aiming at that spot as the boat moves.

### 5.6 Pictures tab

The pictures saved on the server, grouped by day, newest first. Each can be **kept** (protected from automatic deletion), downloaded or deleted. See section 7. Below them, **Video of collision alerts** lists the recordings (section 6.3): time, camera, alert level, target, closest approach, length and size, with a download for each ten-minute file, and a player where your browser can play the video. A recording that is still running cannot be deleted.

### 5.7 Manual tab

- **Views**: **Ahead**, **Starboard**, **Astern** and **Port** point the camera in those directions relative to the boat at the widest zoom. A direction the camera cannot turn to is greyed out. Your own saved views are listed beside them.
- **Move by hand**: arrows to pan and tilt, with a speed setting. The camera moves while you hold the button.

Any manual move, or a view button, ends the camera's current session, like Stop.

### 5.8 Loudhailer tab

Only for cameras with the loudhailer switched on (section 6.5). Press a phrase to play it through the camera's speaker. One phrase plays at a time; **Stop** cuts it off.

### 5.9 Setup tab

- **Recalibrate PTZ** (Dahua): restarts the camera's pan, tilt and zoom drive and lets it find its end stops again. Use it if the camera has lost its position.
- **Saved views**: point the camera by hand, give the view a name and **Save this view**.
- **Calibrate the mounting**: move the camera by hand until a charted mark is exactly in the centre of the picture, enter the mark's position, press **Check** to see what the plugin would change, and **Apply** to keep it (needs an administrator login). Use a mark that is far away and well charted.

## 6. The automatic behaviours

Each of these is a switch per camera in Plugin Config. Any of them can be on at the same time; the next section says who wins.

### 6.1 Always follow the closest vessel

The camera follows the nearest AIS vessel or radar target within **List targets within this range**. It switches to another vessel only if that one is at least 20 % closer, and not more often than every 10 seconds. Moored neighbours count like any vessel. Stop, Home, a manual move or choosing a target pauses it until you switch it on again or the plugin restarts.

### 6.2 Lookout round

The camera visits the vessels around the boat in turn, so one camera can keep an eye on several. Settings: **vessels within this range** (default 3 nautical miles), **vessels per round** (8) and **seconds on each vessel** (10, counted from when the camera has arrived). Vessels with a collision alert come first, then nearest first. Each vessel comes once per round; the list is made again at the start of the next round. With nobody around, the camera goes home. **Next vessel** moves on at once. Do not combine it with following the closest vessel on the same camera.

### 6.3 Collision alerts

The plugin does not work out collision risk. It reacts to `notifications.navigation.closestApproach.*`, which another plugin such as [Collision Alerts](https://www.npmjs.com/package/@signalk/collision-alerts) must raise.

- **Track the vessel that raises a collision alert**: the camera takes the alerting vessel, also from a target you chose. 30 seconds after the alert clears it returns to your earlier target, or to its home preset. Stop, Home, a manual move or a new target win over every alert raised at that moment, until it clears or rises to a higher level. **Lowest collision-alert level that cameras respond to** sets the threshold.
- **Save pictures of a collision alert**: one picture when the camera reaches the vessel and another 30 seconds later.
- **Record video of a collision alert**: needs `ffmpeg` on the server and a Dahua camera. It records from when the camera responds until 15 seconds after it lets go (the camera holds its target 30 seconds after the alert clears, so about 45 seconds after the alert itself), in files of ten minutes, with the camera's sound. Switch on the caption for the camera as well and each recording shows the state, name, range, bearing, speed, CPA and TCPA. **Most disk space for video (GB)** (default 5) deletes the oldest recordings first, and never one that is running. Roughly 15 to 30 MB a minute for a 2560 x 1440 stream, so 5 GB holds a few hours. If ffmpeg is missing or cannot reach the camera the plugin says so in its status and tries again every 30 seconds while the alert lasts; tracking carries on. The recording holds what the microphone hears.
- **Sound the siren on a collision alert (very loud)**: only on camera models known to have a siren. It sounds once per alert for the time set in **Siren duration** (default 3 s). Acknowledging or silencing the alert stops it. It is very loud even at low volume, and plays the sound selected on the camera.
- **Say collision alerts aloud through the camera's speaker** (spoken warnings): once for each alert and level the camera says a sentence such as "collision alarm, vessel, starboard beam, five hundred metres". Acknowledging the alert stops it. **No spoken warnings from this hour … until this hour** sets quiet hours in local time; they silence every spoken warning, including alarms, so rely on the siren and the notifications then. Man-overboard alarms are said even in quiet hours.

### 6.4 Caption on the picture

**Write a caption onto the picture** makes the camera show its state and target in its own video, so every stream and recording carries it: name and MMSI in small type normally, and during a collision alert the state, name, range, true bearing, speed, CPA and TCPA. On a Dahua it uses the second custom title and restores it afterwards. On ONVIF cameras it adds text overlays and removes them afterwards, though some cameras keep the removed text stored.

### 6.5 Loudhailer

**Loudhailer** (Dahua cameras with a speaker) puts recorded phrases on the Loudhailer tab, for example "WARNING. Keep your distance." and "This situation is being recorded on video." **Camera speaker volume** (1 to 100, default 30) is set on the camera before each phrase and is also the volume of its warning sounds. A phrase heard from the masthead needs more volume than you would think; try it with someone on deck first. The wording and the voice can be changed: edit `audio/phrases.json` and run `scripts/generate-audio.sh` (needs espeak-ng and ffmpeg).

### 6.6 Man overboard

**Aim at a man-overboard alarm**: when a man-overboard alarm is raised (`notifications.mob`, for example by the server's MOB button), the camera aims at the position of the alarm, or at your own position if the alarm has none, and holds it while the boat manoeuvres. It beats everything else, including a collision alert.

- **It does not find the person.** A head in the water is a few pixels at best, and the position does not move with current and wind. It only helps someone keep looking the right way.
- A command of yours (Stop, Home, a move, a target) takes the camera back. **Back to MOB** returns it to the alarm.
- When the alarm clears, the camera goes back to what it was doing before, or to its home preset.
- With spoken warnings on, the alarm is said once, for example "man overboard, starboard beam, five hundred metres".
- With **Save pictures of a collision alert** on, a picture is taken on arrival and another 30 seconds later.
- Cameras with a white light get a **Light on / Light off** button during the alarm. **The light is never switched on automatically.** It is switched off when the alarm clears, when you press Stop, and when you choose a new target.

### 6.7 All cameras on one target

With two or more cameras, tick **Point every camera at the target I choose** on the Targets tab, then choose a target as usual. Every camera that can turn to it follows it. A camera that cannot (the gap at the end of its pan range, tilt limits) waits and picks the target up by itself once it can. A camera that fails does not hold up the others. The message tells you how many cameras are tracking and which are waiting. Stop and Home still work per camera.

### 6.8 Passage album and panorama mode

Both take pictures by themselves and both need a place to keep pictures (section 7).

**Passage album** (per camera, **Passage album**): while the boat is under way faster than **under way means faster than** (default 1.5 knots) it takes a picture every **minutes between pictures** (15), and a picture of each vessel that comes closer than **picture of each vessel closer than** (500 m), once per **each vessel once in** (12 hours). An idle camera aims at the vessel, takes the picture and goes home. It never takes the camera from you, from a collision alert or from the lookout round, and takes nothing at night. Set an interval or range to 0 to leave that part out.

**Panorama mode** (per camera, **Panorama mode**): when you are at anchor (`navigation.state` is `anchored`, or an anchor alarm has set the anchor) and the camera is idle, it photographs the same compass bearings every **minutes between rounds** (default 60), every **degrees between the directions** (default 60) starting at north. The pictures use true bearings, so a picture before and after a windy night shows the same direction even though the boat swung; the camera re-checks the boat's heading and aims again if the boat swung while it turned. Directions the camera cannot turn to are skipped. It goes home after each round.

- **At night** decides what happens in the dark: `off` takes no pictures (the default), `camera` carries on and relies on the camera's own night mode and infrared, whose reach is not known; try it before you depend on it.
- The **Panorama** button starts one round at once, also with the switch off, away from the anchor and at night, if nothing else has the camera. A command of yours ends it.
- It detects nothing and is not an anchor alarm. You compare the pictures yourself, in the Pictures tab. Six pictures an hour is about 50 a night; mind the storage limits.

### 6.9 Who wins when several want the camera

From strongest to weakest:

1. **You.** Stop, Home, a manual move, a view or choosing a target always win and pause the automatic behaviours on that camera until they are switched on again (or, for alerts, until the alert clears or rises to a higher level).
2. **Man overboard.**
3. **Collision alert.**
4. **Lookout round** and **follow the closest vessel** (not together).
5. **Passage album**, which only uses an idle camera.
6. **Panorama mode**, which only uses a free camera: no session of yours, no alert, no alarm and no lookout or follow.

## 7. Pictures

**Take picture** saves what the camera sees on the Signal K server. They appear on the Pictures tab, grouped by day.

Each picture is a JPEG with EXIF data: time, your position, camera height, speed and course, the direction the camera looked, the target's position, bearing and distance, and the camera's make and model. For the reference Dahua it also records the lens and the focal length at the zoom used. The comment field is JSON with your navigation data and what Signal K knows about the target. **A picture you share carries your position and navigation data with it**, and some apps strip EXIF.

The oldest pictures are deleted beyond the limit **Most disk space for pictures** (2 GB) or **Delete pictures older than** (90 days), except pictures you marked **keep**, and nothing is saved when less than 500 MB is free. Pictures are never uploaded anywhere.

## 8. Freeboard-SK

In a Freeboard-SK that supports plotter extensions the plugin adds a side panel (the web app, without picture downloads), **Point camera here** on vessels and chart points, and a field-of-view overlay on the chart. Freeboard hides the extension's button until **Show Toolbars** (top right) is on.

The web app and the Freeboard panel are written for Chromium 69 (Navico and B&G displays) and newer; they have not been tried on such a display.

## 9. Settings reference

**Per camera** (under Cameras):

| Setting                                        | Default | What it does                                                                       |
| ---------------------------------------------- | ------- | ---------------------------------------------------------------------------------- |
| Camera in use                                  | on      | Off keeps the settings but the plugin leaves the camera alone                      |
| Always follow the closest vessel               | off     | Section 6.1                                                                        |
| Lookout round                                  | off     | Section 6.2                                                                        |
| Track the vessel that raises a collision alert | off     | Section 6.3                                                                        |
| Sound the siren on a collision alert           | off     | Very loud                                                                          |
| Save pictures of a collision alert             | off     | One on arrival, one 30 s later                                                     |
| Record video of a collision alert              | off     | Section 6.3; needs ffmpeg                                                          |
| Write a caption onto the picture               | off     | Section 6.4                                                                        |
| Loudhailer                                     | off     | Section 6.5                                                                        |
| Camera speaker volume                          | 30      | 1 to 100                                                                           |
| Say collision alerts aloud                     | off     | Section 6.3                                                                        |
| Aim at a man-overboard alarm                   | off     | Section 6.6                                                                        |
| Passage album                                  | off     | Section 6.8                                                                        |
| Panorama mode                                  | off     | Section 6.8                                                                        |
| Panorama mode at night                         | off     | `off` or `camera`                                                                  |
| Down angle of the view buttons                 |         | Degrees below horizontal for Ahead, Starboard, Astern and Port                     |
| Horizontal field of view at widest zoom        | 60°     | Matters as much as the zoom calibration                                            |
| Mounting                                       |         | Height, offsets from the GPS antenna, pan angle at the bow, direction, orientation |

**Global:**

| Setting                                                                                   | Default                     |
| ----------------------------------------------------------------------------------------- | --------------------------- |
| Control tick rate (Hz)                                                                    | 1 to 10                     |
| AIS target stale after (s)                                                                |                             |
| Radar/fused target stale after (s)                                                        |                             |
| Return to home preset after target lost (s)                                               |                             |
| Tracking dead-band (fraction of horizontal field of view) and minimum dead-band (degrees) |                             |
| Default target size (m), used when AIS length is unknown                                  |                             |
| Target size as a fraction of frame width when zooming                                     |                             |
| Maximum slew speed (fraction of camera maximum)                                           |                             |
| Heading stale after (s); tracking stops                                                   |                             |
| Roll/pitch stale after (s); correction is dropped                                         |                             |
| List targets within this range (m)                                                        |                             |
| Lookout round: range, seconds on each vessel, vessels per round                           | 3 nm, 10 s, 8               |
| Passage album: interval, vessel range, once per hours, under way speed                    | 15 min, 500 m, 12 h, 1.5 kn |
| Panorama mode: minutes between rounds, degrees between directions                         | 60 min, 60°                 |
| No spoken warnings from this hour … until                                                 |                             |
| Siren duration on a collision alert (s)                                                   | 3                           |
| Most disk space for pictures (GB), delete pictures older than (days)                      | 2 GB, 90 days               |
| Most disk space for video (GB)                                                            | 5 GB                        |
| Lowest collision-alert level that cameras respond to                                      |                             |
| Resume tracking after a restart                                                           |                             |

The plugin's own help text for each setting, and the allowed range of each number, are shown in Plugin Config.

## 10. When something does not work

- **The state says out-of-range.** The camera cannot turn to the target now: the gap at the end of its pan range, or a tilt limit. It waits where it is and carries on when the target comes within reach.
- **The state says lost.** There is no recent data on the target (AIS or radar stale). After the time set in **Return to home preset after target lost** the camera goes home.
- **The camera points a few degrees off.** Calibrate the mounting (section 5.9). Check that the plugin gets a good heading. Heading and attitude that update about once a second limit how steady a long zoom can be.
- **The web app says "no roll/pitch correction".** The server has no recent roll and pitch. Tracking works, but less accurately in a seaway.
- **Offline.** The web app cannot reach the server. It tries again by itself.
- **The controls are missing.** You are logged in read-only, so the app is view-only. Log in with write access.
- **A move does not stop at once.** A Dahua move in flight cannot be interrupted, so long slews are made in 30° steps and a stop can take about 2 seconds.
- **The camera seems stuck or has lost its position.** Setup → Recalibrate PTZ (Dahua).
- **Nothing happens after switching on an automatic behaviour.** Check that the camera is not paused by a command of yours (section 6.9), that the camera is in use, and that the conditions hold (under way, at anchor, an alert raised).
- **No speaker, siren or light.** These only work on Dahua models known to have them. The buttons and switches have no effect on other cameras.
- **Pictures are missing.** Check free disk space and the picture storage limits.

## 11. Safety and privacy

- The camera is an aid. It does not find a person in the water, does not detect a dragging anchor, does not judge collision risk and is not a replacement for a lookout, your own alarms or the collision-alert plugin.
- The siren and the speaker can be very loud. Try them with the volume low.
- The camera password is stored in plain text in the plugin's configuration. Use a camera account with limited rights.
- Pictures contain your position and navigation data. Think before you share them.
- Video of an alert includes the camera microphone's sound, so it can hold what people aboard say.
- The camera's login is on the command line of the recording program, where other users of the same computer can see it.
- Camera credentials and Signal K logins never belong in a public place.
