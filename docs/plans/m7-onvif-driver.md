# Implementation Plan: M7 ONVIF driver

## Overview

The generic backend: ONVIF PTZ over a small SOAP client.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §5, §12; ARCHITECTURE §2.4.

## Approach

Own SOAP client rather than the `onvif` package, for per-request timeouts and control over polling. Degrees per camera come from configuration (ONVIF's generic space has none). Feedback is declared `commanded` (no runtime detection). The spherical-degrees position space some cameras offer is not used.

## Test Strategy

A fake camera replaying responses recorded from the reference Dahua (addresses scrubbed), checking the password digest. On hardware (`test/hardware/behaviour.hw.test.ts`, 2026-12-07) absolute, continuous, stop and preset moves work, checked against the native API: pan and tilt arrive within 0.05°. Zoom is linear in the ONVIF value, from 1.0 at 0.2 to 3.95 at 1.0 on the camera's own scale, so its mapping is `zoomAtZero` 0.26 and `zoomMax` 3.95.

## Implementation Steps

- [x] Record fixtures
- [x] Tests
- [x] `onvif-soap.ts`, `onvif-driver.ts`, config mapping, factory
- [x] Hardware check of absolute, continuous, stop and preset moves

## Files to Create/Modify

`src/camera/{onvif-soap,onvif-driver,factory}.ts`, `src/{types,config}.ts`, `test/camera/onvif-driver.test.ts`, `test/helpers/fake-onvif.ts`, `test/fixtures/onvif/`.
