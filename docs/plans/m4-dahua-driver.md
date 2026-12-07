# Implementation Plan: M4 Camera driver interface and Dahua driver

## Overview

Define the `CameraDriver` interface the tracker uses and implement the Dahua native-API backend, with real position feedback, limits read from the camera and a zoom mapping measured on the reference unit.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §2 (camera feedback and limits), §12 (two backends). ARCHITECTURE §2.4.

## Approach

- `src/camera/driver.ts`: `CameraDriver`, `CameraCaps` (limits, feedback quality, speeds), `CameraPose`, `CameraError` (`timeout | auth | http | network | protocol`).
- `src/camera/digest-auth.ts`: small HTTP digest client on Node `fetch` with per-request timeouts (MD5, qop=auth, nonce reuse, one re-challenge on 401).
- `src/camera/dahua-driver.ts`: `PositionABS`, continuous moves (`Left|Right|Up|Down|LeftUp…` with `start`/`stop`), `GotoPreset`, `getStatus` for pose, snapshot via `snapshot.cgi`. Pan/tilt limits come from `getCurrentProtocolCaps` (`PtzMotionRange`: pan 0-355, tilt -15..90 on the reference unit).
- Measured on the reference camera (2026-12-07): `PositionABS` zoom argument 1..128 saturates at 128 = 3.95x, not the 5x in the caps, and is non-linear (1 → 1.00x, 32 → 1.67x, 64 → 2.40x, 96 → 3.14x, 128 → 3.95x). The driver keeps this lookup table, interpolates it, and reports `zoomMax` 3.95.
- Direction mapping measured earlier: `Left` raises the pan angle, `Right` lowers it, `Up` lowers the tilt angle, `Down` raises it.
- `hfovWide` is not exposed by the camera; it comes from the camera config (default 60°) and is added to the config schema here.
- A factory `createDriver(config)` picks the backend (ONVIF arrives in M7).

## Test Strategy

- Unit: digest client against a local HTTP server that checks the digest hash; Dahua driver against a fake Dahua server built from recorded real responses (`test/fixtures/dahua/`), recording the commands it receives.
- Edge cases: 401 flow, wrong password, timeout, HTTP 500, malformed status, zoom table interpolation and clamping, velocity-to-code mapping, stop on zero velocity.
- Hardware: `test/hardware/dahua.hw.test.ts` runs only with `CAMERA_HW=1` plus address and credentials in the environment; it reads caps and pose, makes a small move and restores preset 3.

## Implementation Steps

- [x] `driver.ts`, `digest-auth.ts`, `dahua-driver.ts`, `factory.ts`
- [x] `hfovWide` in `CameraConfig`, schema and `mergeSettings`
- [x] Fake Dahua server and tests first; confirm they fail
- [x] Hardware test run on the reference camera

## Files to Create/Modify

`src/camera/*`, `src/types.ts`, `src/config.ts`, `test/camera/*`, `test/helpers/fake-dahua.ts`, `test/hardware/dahua.hw.test.ts`, `test/fixtures/dahua/*`.
