# Implementation Plan: M18 View buttons

## Overview

One tap shows the bow, stern, either side or a saved spot such as the anchor roller,
for docking and anchoring.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §7, §8, §9.

## Approach

- Ahead, astern, port and starboard are computed from `mounting.panZero` and
  `panSign`, with a settable down angle. No setup needed.
- Saved views: name, pan, tilt, zoom, stored by the plugin in camera coordinates
  (not as camera presets, so it works on every backend and uses no preset numbers).
- "Save this view" and delete need an administrator login; using a view needs
  read/write.
- Choosing a view stops tracking, like a manual move. Collision alert and MOB handling
  treat it as a user command.
- Views are relative to the boat, so no heading is needed.
- A direction inside the camera's dead zone is shown disabled.

## Test Strategy

- Unit: the four directions for both pan signs and mountings, unreachable directions,
  storage across restart, permissions.
- Hardware: check each built-in direction once the camera is mounted.

## Implementation Steps

- [ ] View geometry and storage, with tests
- [ ] `GET/POST/DELETE /cameras/:id/views`, `POST /cameras/:id/views/:name/go`
- [ ] Webapp buttons on the Manual tab
- [ ] SPEC, README, CHANGELOG

## Files to Create/Modify

New `src/views/`, `src/tracker/session-manager.ts`, `src/api/routes.ts`, `public/`.
