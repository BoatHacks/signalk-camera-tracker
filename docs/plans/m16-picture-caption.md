# Implementation Plan: M16 Caption on the picture

## Overview

Write what the camera is looking at into its own picture, so every viewer of the stream,
and every snapshot, shows it. To be built early.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §6.2, §9; ARCHITECTURE §2.4 (driver);
[camera findings](../camera-findings.md) ("Text overlay").

## Approach

- Use the ONVIF media service (`CreateOSD`, `SetOSD`, `DeleteOSD`) through the existing
  SOAP client, for the Dahua backend too. Cameras that offer no OSD service get no
  caption and say so.
- Normal tracking: name and MMSI only, in a small font. Targets without an MMSI show the
  name alone.
- Collision alert: name, range, bearing, speed, CPA and TCPA (the last two when the
  notification provides them).
- MOB: "MOB" with range and bearing.
- Not tracking: nothing.
- Create the lines once and keep their tokens (stored in the plugin's data directory, so
  a restart does not create more).
- On the reference camera the first created line is stored as the channel name: save it
  first and restore it when the caption is switched off.
- Update at most once a second and only on change. Never make aiming wait for it.
- Blank the lines when tracking ends and on plugin stop and start.
- Small font: ONVIF has an optional `FontSize`; whether the reference camera honours it is
  untested. The camera's own widget settings are the fallback.
- Per camera setting, **off by default**, since it also appears in recordings made by
  other software.

## Test Strategy

- Unit: text formatting and truncation (about 65 characters), rate limit, token reuse,
  name save and restore, unsupported camera.
- Fake ONVIF: the OSD requests.
- Hardware: look at a snapshot while tracking, then confirm the channel name is intact
  after switching off.

## Implementation Steps

- [ ] OSD calls in the SOAP client and tests
- [ ] Optional driver member for captions
- [ ] Caption composer fed by tracker snapshots
- [ ] Config, README, CHANGELOG

## Files to Create/Modify

`src/camera/`, new `src/caption/`, `src/config.ts`, `src/types.ts`, `src/index.ts`.
