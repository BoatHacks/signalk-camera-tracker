# Implementation Plan: M9 Mounting calibration

## Overview

Find the camera's pan-zero offset by pointing it at a mark of known position, with the manual controls needed to do that.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §6.1, §10.1; ARCHITECTURE §2.5.

## Approach

`geometry/calibration.ts` (pure) inverts the aim for one mark, including roll and pitch, and reports the tilt error as a check on height and orientation. The mast offset is not solved: it hardly changes the bearing of a distant mark. Pan direction and orientation stay settings. Manual moves have a 1.5 s dead-man stop.

## Test Strategy

Round trip against `computeAim` for both pan directions; manager and route tests with a fake camera. Not exercised on a mounted camera or on the boat.

## Implementation Steps

- [x] Tests
- [x] Calibration, jog, routes, saving the result into the plugin options
- [ ] Calibrate on the boat

## Files to Create/Modify

`src/geometry/calibration.ts`, `src/tracker/session-manager.ts`, `src/api/routes.ts`, `src/index.ts`, `src/camera/dahua-driver.ts`.
