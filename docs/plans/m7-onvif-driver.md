# Implementation Plan: M7 ONVIF driver

## Overview

The generic backend: ONVIF PTZ over a small SOAP client.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §5, §12; ARCHITECTURE §2.4.

## Approach

Own SOAP client rather than the `onvif` package, for per-request timeouts and control over polling. Degrees per camera come from configuration (ONVIF's generic space has none). Feedback is declared `commanded` (no runtime detection). The spherical-degrees position space some cameras offer is not used.

## Test Strategy

A fake camera replaying responses recorded from the reference Dahua (addresses scrubbed), checking the password digest. On hardware only read-only calls were run (profile discovery, status, snapshot); moves through this driver have not been exercised on the real camera.

## Implementation Steps

- [x] Record fixtures
- [x] Tests
- [x] `onvif-soap.ts`, `onvif-driver.ts`, config mapping, factory
- [ ] Hardware check of absolute, continuous, stop and preset moves

## Files to Create/Modify

`src/camera/{onvif-soap,onvif-driver,factory}.ts`, `src/{types,config}.ts`, `test/camera/onvif-driver.test.ts`, `test/helpers/fake-onvif.ts`, `test/fixtures/onvif/`.
