# Implementation Plan: M16 Caption on the picture

## Overview

Write what the camera is looking at into its own picture, so every viewer of the stream,
and every snapshot, shows it. To be built early.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §6.2, §9; ARCHITECTURE §2.4 (driver);
[camera findings](../camera-findings.md) ("Text overlay").

## Approach

- Dahua backend: the camera's second custom title (`VideoWidget`), saved before use and
  restored afterwards. ONVIF backend: `CreateOSD`, `SetOSD`, `DeleteOSD`.
- The first line is the state (acquiring, tracking, out-of-range, lost); the webapp hides
  its own state label over the video while the caption carries it.
- Normal tracking: then name and MMSI only, font size 32. Targets without an MMSI show the
  name alone.
- Collision alert: name, range, bearing, speed, CPA and TCPA (the last two when the
  notification provides them), in the camera's own font size.
- Idle, error or recalibrating: nothing; the webapp's label says it.
- What the driver needs to undo a caption is stored in the plugin's data directory, so a
  caption left by a crash is removed at the next start.
- Written at most every 2 s and only on change. Aiming never waits for it.
- Per camera setting, **off by default**, since it also appears in recordings made by
  other software.
- A "MOB" caption belongs to [M14](m14-man-overboard.md).

## Test Strategy

- Unit: text formatting and truncation, write limit, restore, leftovers, refusing camera.
- Fake Dahua and ONVIF: the requests.
- Hardware: pictures with each caption and after removal; camera settings compared.

## Implementation Steps

- [x] Caption composer and writer, with tests
- [x] Dahua and ONVIF driver members
- [x] Config, SPEC, README, CHANGELOG
- [x] See it from a running server while tracking

## Built

Unit-tested. On the reference camera both drivers wrote and removed sample captions, and
the Dahua backend left the settings as it found them. The ONVIF backend does not on this
camera (see the findings); its changes were undone by hand. In a running Signal K server
the Dahua backend captioned a followed vessel and removed the caption afterwards.

Not checked: a collision alert from a real producer, and the hidden webapp label in a
browser.

## Files to Create/Modify

`src/caption/`, `src/camera/`, `src/tracker/session-manager.ts`, `src/config.ts`,
`src/types.ts`, `src/index.ts`.
