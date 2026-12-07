# Implementation Plan: M2 Geometry

## Overview

A pure module that turns own-ship pose, a target position and a camera mounting into the pan, tilt and zoom the camera should be commanded to, and says whether that pose is reachable. No Signal K, camera or timer code.

## Relevant SPEC/ARCHITECTURE Sections

- SPEC §2 (reference frames, camera limits), §3 (`out-of-range`), §4 (Aim), §9 (default target size, zoom fill), §13 (mounting, upright/inverted)
- ARCHITECTURE §2.3 (Geometry), §3 (data models)

## Approach

Three small modules under `src/geometry/`:

- `angles.ts`: `wrap360`, `wrapPi`, degree/radian helpers, `angularDistance`.
- `earth.ts`: great-circle `distance` and `initialBearing` (haversine), and `offsetPosition` to move a position by metres north/east.
- `aim.ts`: `computeAim(input)` and `hfovAtZoom(limits, zoom)`.

`computeAim` steps:

1. Camera position = GPS position plus the mounting offsets (forward, starboard) rotated by heading.
2. Range and true bearing from the camera to the target.
3. Depression angle: `atan2(cameraHeight - targetHeight, range) + range / (2 * R_eff)`, where `R_eff` is 7/6 of the earth's radius (standard atmospheric refraction, k = 0.13). The same formula gives the right horizon dip.
4. Boat attitude: build the unit vector to the target in a heading-aligned frame (x forward, y starboard, z down) and rotate it by the inverse of roll then pitch, so pan and tilt are in the boat's own frame, where the camera is mounted. Missing attitude means no correction. Roll is positive to starboard and pitch positive bow up, as in Signal K.
5. Camera pan = `panZero + panSign * relativeBearing`; camera tilt = depression for an `upright` mount and its negative for an `inverted` mount (the tilt mapping is a documented assumption until mounting calibration, M9).
6. Reachability: pan outside the camera's range (the Dahua's 5° dead zone) or tilt outside its limits gives `reachable: false` with a reason, and `pan`/`tilt` clamped to the nearest reachable pose so the tracker can hold there.
7. Zoom: the magnification at which the target (AIS length or the default size) fills `zoomFillFraction` of the frame width, from `tan(hfov/2) = tan(hfovWide/2) / zoom`, clamped to the camera's zoom range.

Units: Signal K quantities (heading, roll, pitch, bearing) in radians, positions in degrees, distances in metres; camera-facing pan, tilt and field of view in degrees; zoom as optical magnification (drivers map it to wire units later).

Alternative considered: ENU local-plane maths instead of great-circle. Rejected: the haversine form is as short and stays exact at long range.

## Test Strategy

Unit tests only, with hand-checkable numbers (no fixtures needed):

- `earth`: 1° of latitude is 111.2 km, due-north/due-east bearings, symmetry, zero distance, antimeridian crossing.
- `angles`: wrapping at the boundaries and negative inputs.
- `aim`: target ahead, abeam and astern; heading changes; `panZero` and `panSign`; offsets shortening the range; depression at 1 km from 15 m (about 0.86°) and the horizon dip; roll (target abeam: tilt shifts by the roll angle) and pitch (target ahead: tilt shifts by the pitch angle); missing attitude; the dead zone (clamps to the nearer edge); tilt limits above and below; inverted mount; zoom for small and large targets and both clamps; no NaN when the target is on top of the camera.
- Hardware: none.

## Implementation Steps

- [x] Write this plan
- [x] Add `CameraLimits` and `Aim` types to `src/types.ts`
- [x] Tests first: `test/geometry/angles.test.ts`, `earth.test.ts`, `aim.test.ts`; confirm they fail
- [x] `src/geometry/angles.ts`, `earth.ts`, `aim.ts`
- [x] Typecheck, test, build and lint all green
- [x] Update ARCHITECTURE §2.3 if the final shape differs; mark M2 done in `docs/plans/README.md`
- [x] Commit types, tests and implementation separately

## Files to Create/Modify

- `src/types.ts` (add `CameraLimits`, `Aim`, `AimInfo`)
- `src/geometry/angles.ts`, `src/geometry/earth.ts`, `src/geometry/aim.ts`
- `test/geometry/angles.test.ts`, `test/geometry/earth.test.ts`, `test/geometry/aim.test.ts`
- `ARCHITECTURE.md`, `docs/plans/README.md` (status only)
