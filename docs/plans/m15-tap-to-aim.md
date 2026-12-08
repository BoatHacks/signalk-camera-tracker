# Implementation Plan: M15 Tap to aim and correct

## Overview

Tapping the video centres that spot. While tracking, the same tap tells the plugin how
far off it aimed, and it applies that correction. Tilt play of 1.4 to 2 degrees on the
reference camera is more than the depression of a target 1 km away.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §7 (UI), §8 (persistence), §13 (aiming precision);
[camera findings](../camera-findings.md) ("Tilt has play", "Click to aim").

## Approach

- Compute the angles from the tap and the field of view at the current zoom
  (`hfovAtZoom`), then make a normal absolute move. This works on every backend. The
  camera's own `moveDirectly` was rejected: Dahua only, and it was far off in one try
  from a steep tilt.
- The wide end has strong barrel distortion, so taps near the edge are approximate; a
  second tap settles it.
- While tracking, the tap sets a **session correction** (pan, tilt) added to every aim.
  It is dropped when the target changes.
- "Keep correction" (administrator): save the pan part into `mounting.panZero`, and the
  tilt part into a new `mounting.tiltOffset`. Show both values before saving.
- A tap while idle only moves the camera.

## Open questions

- Should the correction carry over to the next target by default? Tilt play depends on
  the direction of approach, so it may not.
- Would finishing every move from the same side remove the play? Measure first; it is a
  smaller change if it works.

## Test Strategy

- Unit: tap-to-angle for centre, corners, inverted mounting and both pan signs;
  correction applied, cleared and saved.
- Webapp: tap coordinates with a letterboxed picture.
- Hardware: tap a known mark at wide and full zoom and measure the remaining error.

## Implementation Steps

- [ ] Measure same-side approach on the reference camera
- [ ] Pure tap-to-angle geometry and tests
- [ ] Correction in the tracker; `POST /cameras/:id/aim`
- [ ] `mounting.tiltOffset` in config and geometry
- [ ] Webapp tap handling, "Reset" and "Keep correction"
- [ ] SPEC, README, CHANGELOG

## Files to Create/Modify

`src/geometry/`, `src/tracker/`, `src/api/routes.ts`, `src/config.ts`, `src/types.ts`,
`public/`.
