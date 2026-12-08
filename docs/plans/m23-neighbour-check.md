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
- Webapp: pick a direction and step through its pictures over time.
- No automatic detection of movement; a person compares.

## Open question

- At night most pictures will be black apart from anchor lights. Still useful?

## Test Strategy

- Unit: bearing to pan with changing heading, skipped directions, anchored detection,
  abort on a user command or alarm.
- Hardware: two rounds with the camera turned between them.

## Implementation Steps

- [ ] Round scheduler with tests
- [ ] Settings
- [ ] Compare view in the Pictures tab
- [ ] SPEC, README, CHANGELOG

## Files to Create/Modify

`src/snapshots/`, `src/tracker/session-manager.ts`, `src/geometry/`, `src/config.ts`,
`public/`.
