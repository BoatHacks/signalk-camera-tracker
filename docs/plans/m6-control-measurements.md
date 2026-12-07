# Implementation Plan: M6 Control-loop measurements

## Overview

Measure how the reference Dahua follows commands, pick the default control style, and adapt the driver and tracker to what the camera really does.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §12, §13 (control loop); ARCHITECTURE §2.4, §2.5.

## Findings (DH-SD3C405DB, native HTTP API, 2026-12-07)

Measured with `scripts/measure-control.mjs` and `scripts/measure-concurrency.mjs`.

- A `PositionABS` HTTP call **blocks until the move has finished** (about 0.4 s for 1.5°, 2.9 s for 60°).
- A second `PositionABS`, a `stop`, a continuous start or a `GotoPreset` sent meanwhile **queues behind it**. An absolute move in flight cannot be aborted.
- `getStatus` answers during a move with the live position.
- `status.MoveStatus` stays `Moving` for several seconds after arrival, so arrival is judged by position.
- Continuous moves return in about 120 ms and `stop` interrupts them. Speed levels 1-8 give 4.3, 8.3, 13.0, 17.2, 20.5, 24.1, 27.9, 30.7 °/s of pan.
- The earlier "2.2 s start delay" on large jumps was the blocking call, not the camera hesitating.
- `PositionABS` `arg4` is not a speed.

## Approach

Keep **absolute** moves as the default: tracking steps are small and finish well within a second, and the camera aims exactly where told without a velocity controller to tune. Three changes make that safe:

1. The tracker starts a move without waiting for it, keeps reading the position meanwhile, and sends nothing new until it finishes.
2. Large slews are split into steps of at most 30° (`CameraCaps.maxStepDegrees`), so a stop takes effect within about 2 s and the aim is recomputed on the way.
3. The driver sends `stop` ahead of anything it still has queued and drops those queued moves; status and snapshots never wait for moves; moves have a longer timeout than queries.

Velocity control stays available in the driver interface but the tracker does not use it. It is the candidate if tracking at high zoom turns out to be jerky on the mast.

## Test Strategy

Unit tests against the fake camera and fake driver. Real-camera checks: `test/hardware/dahua.hw.test.ts` (`CAMERA_HW=1`) and `behaviour.hw.test.ts`. On 2026-12-07 a stepped slew of 140° reached `tracking` in about 15.6 s, a stop during a long slew returned in about 0.7 s with the camera coming to rest where it was, and status answered during a move. Zoom travels much longer than pan and tilt (several seconds after they have arrived).

## Implementation Steps

- [x] Measure
- [x] Tests for the driver lanes and the tracker's in-flight, stepping and stop-during-tick behaviour
- [x] Driver and tracker changes
- [x] SPEC §12/§13, ARCHITECTURE §2.4/§2.5

## Files to Create/Modify

`src/camera/{driver,dahua-driver}.ts`, `src/tracker/tracker.ts`, `test/helpers/fake-driver.ts`, tests, `scripts/measure-*.mjs`.
