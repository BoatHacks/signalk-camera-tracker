# Changelog

## Unreleased

- In the dark and night colours of Signal K UI the web app stays dark and its pictures are no longer negatives
- Video of collision alerts: from when a camera responds until 15 s after it lets go, the main stream is copied into files of ten minutes with sound, kept to a disk limit (5 GB by default, oldest first); a Videos list in the Pictures tab (off by default; needs ffmpeg and a Dahua camera)

## 0.1.1

- User manual (`USER_MANUAL.md`), and a README brought up to date: install steps, all automatic behaviours, the newer routes, known limits
- Screenshots of the web app for the plugin registry
- Release workflow that publishes to npm with trusted publishing, and the Signal K plugin CI workflow
- The web tests run on Node 26 as well

## 0.1.0

- Track AIS vessels, fused radar targets and positions with ONVIF or Dahua PTZ cameras, compensating for heading, roll and pitch
- Signal K PUT handlers, deltas, notifications and REST routes
- Webapp with manual moves and mounting calibration
- Per-camera zoom calibration in Plugin Config
- Waypoints as targets in the webapp, a range limit for the target list and an off switch per camera
- A session says when roll and pitch are not being corrected
- Console-style webapp and Freeboard panel: day and night from `environment.mode`, state colours, offline notice, ranges in the server's units
- Magnetic heading is used when true heading lags behind it
- Freeboard-SK plotter extension with a field-of-view overlay; its side panel is the webapp itself
- Saved pictures with full EXIF (with lens data for the reference Dahua), own navigation data and target details: a button, optionally collision alerts, and a Pictures tab
- Collision alerts: track the alerting vessel, with an optional siren on known camera models
- Optional caption on the camera's picture: the target's name and MMSI, and motion and closest approach during a collision alert
- The zoom slider zooms as you move it, shows the current zoom while automatic, and has a scale
- "Recalibrate PTZ" under Setup restarts a Dahua camera's pan, tilt and zoom drive
- The target list shows each vessel's speed
- Track with all cameras: one target for every camera that can turn to it; the others wait until they can
- Panorama mode: at anchor, pictures of fixed true bearings every hour, aimed again if the boat swings during the move, with an option for the night (off by default) and a Panorama button for one round on request
- Man overboard: cameras aim at a man-overboard alarm and hold it, with a way back after your own commands and a white-light button (off by default)
- Passage album: pictures at intervals under way and of vessels that come close, grouped by day (off by default)
- Spoken warnings: collision alerts said aloud through the camera's speaker, with quiet hours (off by default)
- Loudhailer: ten recorded phrases through the camera's speaker (Dahua), off by default
- Lookout round: the camera visits the vessels nearby in turn (per camera, off), with a "Next vessel" button
- "In view" list on the Targets tab: the vessels and waypoints inside the camera's picture, left to right
- View buttons: Ahead, Starboard, Astern and Port, and views saved by name
- Dahua requests no longer fail with "camera rejected the credentials" when several are made at once
- The webapp says it is view-only, with a login link, instead of silently hiding controls
- Webapp redesign: full-width live video that each screen can switch off, readout beside tabs for each way of steering, new top bar
- Per-camera "always follow the closest vessel", in Plugin Config and the webapp
