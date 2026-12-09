# Implementation Plan: M17 What am I looking at?

## Overview

List the vessels and waypoints that are inside the camera's current view, however it got
there, with their bearing and range.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §5 (inputs), §6.1, §7; ARCHITECTURE §2.3 (geometry).

## Approach

- Invert the aim: from the camera pose, mounting, heading and attitude, get the true
  bearing and depression of the picture centre.
- A candidate is in view if its bearing is within half the horizontal field of view and
  its depression within half the vertical one, plus a margin for tilt play and slow
  heading updates. Horizontal position is the reliable part.
- `GET /cameras/:id/in-view` returns candidates ordered from left to right, each with
  its approximate horizontal position in the picture (0 to 1).
- Webapp: an "In view" list on the Targets tab; tap an entry to track it.
- Later, optional: labels over the video at those positions.
- It cannot know about obstructions: something behind a headland still counts. Say so.

## Test Strategy

- Unit: round trip with the existing aim geometry, heading wrap at 0/360, inverted
  mounting, both pan signs, wide and narrow zoom.
- Hardware: point at a known mark and check it is listed.

## Implementation Steps

- [x] Inverse geometry and tests
- [x] Waypoint candidates on the server side
- [x] Route and webapp list
- [x] SPEC, README, CHANGELOG

## Built

Margins are 2° across and 3° up and down; targets are taken to sit at the waterline, and
the picture to be 16 by 9. Angles in the reply are radians (field of view in degrees), as
in `/targets`. The list is polled every 2 s while the Targets tab is shown. Labels over
the video were not done. Not checked on hardware: pointing at a known mark and finding it
listed.

## Files to Create/Modify

`src/geometry/`, `src/targets/target-source.ts`, `src/api/routes.ts`, `public/`.
