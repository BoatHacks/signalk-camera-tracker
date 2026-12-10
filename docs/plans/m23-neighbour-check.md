# Implementation Plan: M23 Neighbour check

## Overview

At anchor, photograph the surroundings in the same compass directions every so often, to
compare after a windy night.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §8. Needs [M20](m20-event-snapshots.md).

## Approach

- Directions are **true bearings** (default every 60 degrees), so pictures stay
  comparable while the boat swings. Directions inside the dead zone are skipped and
  noted.
- Runs every N minutes (default 60, off by default) while anchored (anchor position
  set, or `navigation.state` is `anchored`) and only when the camera is idle. It returns
  home afterwards.
- Widest zoom, level horizon.
- At night (`environment.mode`) the round forces the camera's infrared night mode and
  infrared light, then restores the previous settings, also after an abort or restart.
  How far the light reaches is unknown, so try it first. Dahua backend only; other
  cameras rely on their own day/night switching.
- Webapp: pick a direction and step through its pictures over time.
- No automatic detection of movement; a person compares.

## Test Strategy

- Unit: bearing to pan with changing heading, skipped directions, anchored detection,
  abort on a user command or alarm.
- Hardware: two rounds with the camera turned between them, one in the dark.

## Implementation Steps

- [x] Round scheduler with tests
- [ ] Infrared control in the driver, with restore (left out)
- [x] Settings
- [ ] Compare view in the Pictures tab (left out; pictures are grouped by day)
- [x] SPEC, README, CHANGELOG

## Built

Decided 2026-12-10, after the first reading: a cut-down version called panorama mode,
at anchor with the camera idle only, with a per-camera night setting (`off`: no pictures
at night, or `camera`: the camera's own night mode). The plugin does not touch the
camera's infrared settings, and there is no compare view. Both can follow once real
night pictures from the mast show whether they would be worth it.

## Files to Create/Modify

`src/snapshots/`, `src/camera/`, `src/tracker/session-manager.ts`, `src/geometry/`, `src/config.ts`,
`public/`.
