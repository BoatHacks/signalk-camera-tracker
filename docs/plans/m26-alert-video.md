# Implementation Plan: M26 Video of a collision alert

## Overview

Record video of a camera for the whole of a collision alert it responds to, and keep
the clips in the picture store with a small record of what they show.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §3 (new subsection after the passage album). Needs [M20](m20-event-snapshots.md)
(picture store, reasons) and [M16](m16-picture-caption.md) (the caption is in the
camera's own video, so every clip carries state, name, range, bearing, speed, CPA and TCPA).

## Decisions (2026-12-13)

- **Scope:** the whole alert, from the moment the camera responds to it until 15 s after it
  clears. An alert that comes back inside the tail continues the same recording.
- **Split:** a new file every 10 minutes, so a long alert never makes one huge or lost file.
- **No pre-roll:** nothing runs until an alert starts.
- **Stream:** the main stream, video copied as it is (no re-encoding).
- **Audio:** on. The camera's A-law audio is converted to AAC (cheap) so the mp4 plays
  everywhere; a per-camera audio switch was left out. The README says plainly that a
  clip includes what the camera's microphone hears.
- **Quota:** 5 GB for videos in total (setting), oldest deleted first, separate from the
  picture quota. A clip of a running alert is never deleted.
- Off by default, a per-camera switch in Plugin Config.

## Approach

- `ffmpeg` child process per recording: RTSP over TCP, `-c:v copy -c:a aac`, fragmented
  mp4 (`frag_keyframe+empty_moov`) so a file killed by a crash or power loss still plays.
  The segment muxer cuts every 600 s.
- Stream address from the driver (Dahua: `/cam/realmonitor?channel=1&subtype=0`); the camera
  login is passed through the environment of the child, never on the command line, and
  scrubbed from every log line. Other drivers can say they have no stream; the switch is
  then not offered.
- Starts from the same place that starts the alert pictures, stops 15 s after the response
  to the alert ends. Plugin stop and a user taking over the camera do not end it (the alert
  does); plugin stop finishes the file cleanly.
- A `.json` beside each clip: start and end time, own position, the target and its alert
  level, CPA and TCPA at the start, camera model.
- ffmpeg missing, stream refused or a child that exits early: one message, a visible
  state in the webapp, retry after 30 s while the alert lasts. Never blocks tracking.
- Leftover temporary files from a crash are closed or removed at the next start.
- Webapp: a Videos list in the Pictures tab (time, length, size, alert level), playback
  where the browser can play HEVC, and download. Routes under
  `/cameras/<id>/videos`.

## Test Strategy

- Unit: start and stop on alert, tail and resume inside the tail, a new file every
  10 minutes (fake clock), quota deletes oldest and spares the running clip, secrets
  never in arguments or logs, restart cleanup.
- A fake ffmpeg (small script) stands in for the process; no camera needed.
- Hardware: a real alert on the reference camera, then play the clip back; check the file
  size per minute at sea.

## Implementation Steps

- [x] Recorder with fake ffmpeg and tests
- [x] Driver stream address (Dahua)
- [x] Hook into alert response, tail and resume
- [x] Quota and cleanup
- [x] Settings (switch, quota)
- [x] Routes and webapp list
- [x] SPEC, README, USER_MANUAL, CHANGELOG

## Built

As decided, with two differences found on the way. ffmpeg cannot read the stream address from a file, so the camera's login is on its command line (visible to other users of the computer); it is taken out of every message. The camera holds its target 30 s after an alert clears, so a recording ends about 45 s after the alert (30 s hold, then the 15 s tail). Not yet tried on the camera in a real alert.

## Open

- Whether HEVC plays in the webapp's browser (Chromium 69 floor will not); download is
  the fallback, and a small H.264 sub-stream preview is not part of this milestone.
- Real size per minute under way; the 5 GB quota may need to be larger.

## Files to Create/Modify

`src/video/` (new), `src/camera/`, `src/tracker/session-manager.ts`, `src/api/routes.ts`,
`src/config.ts`, `public/`, `test/video/`.
