# Implementation Plan: M5 Tracker

## Overview

The per-camera tracker: the state machine from SPEC §3 and a control loop that reads pose and target, computes the aim, and commands the camera, with safe behaviour on stale data, lost targets, unreachable poses and camera errors.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §2, §3, §9 (defaults). ARCHITECTURE §2.5.

## Approach

- `Tracker` takes the driver, pose source, target source, settings and camera config plus an injectable clock; `tick()` is one control step so tests drive it without timers, and `start()` schedules it at `tickRateHz`.
- Control style for now is **absolute**: one `moveAbsolute` when the aim leaves a dead-band around the last command (`max(deadBandMinDegrees, deadBandFovFraction × current hfov)`) or the zoom changes by more than 8%. Velocity control and slew-speed capping wait for the M6 measurements.
- States and transitions follow SPEC §3: `idle`, `acquiring` (until the camera is within twice the dead-band of the aim, by feedback when the driver reports true feedback, else by estimated slew time), `tracking`, `out-of-range` (hold at the clamped pose, resume automatically), `lost` (target missing or stale; hold, then after `lostToHomeSeconds` go to the home preset and return to `idle`), `error` (pose data stale, no camera height, camera failure; stop the camera, retry every tick, resume automatically).
- Safety: `stop()` on every hold or error entry, on user stop and on dispose; a watchdog sends a stop and flags an error if one control step hangs longer than 5 s.
- Camera height: mounting height, else `design.airHeight`, else an error state.

## Test Strategy

Unit tests with a fake driver (records commands, scriptable pose and failures), the Signal K fake data from M3 and a mutable clock: acquisition and arrival, dead-band, dead zone and recovery, stale heading and recovery, lost target and return to home, camera errors and recovery, user stop, restart with a new target, interval scheduling and overlap guard with fake timers, the watchdog, missing camera height.

## Implementation Steps

- [x] Fake driver helper and tests first; confirm they fail
- [x] `src/tracker/tracker.ts`
- [x] Typecheck, test, lint

## Files to Create/Modify

`src/tracker/tracker.ts`, `test/helpers/fake-driver.ts`, `test/tracker/tracker.test.ts`.
