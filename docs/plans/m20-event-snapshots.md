# Implementation Plan: M20 Event snapshots

## Overview

Save a picture when something happens (collision alert, MOB, a button press), with the
time, own position and target recorded. Later milestones use the same store. To be built
early.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §8 (persistence), §10.2; ARCHITECTURE §9.

## Approach

- Store under the plugin's data directory: `snapshots/<date>/<time>-<camera>.jpg` and a
  small `.json` file beside it (why it was taken, camera, pose, own position, target id,
  name, range, bearing). No export of the Signal K data tree.
- Every picture gets EXIF written by the plugin; the reference camera's JPEGs carry
  none.
  - Time: original and digitised time with milliseconds and UTC offset; GPS date and
    time.
  - Position: own latitude, longitude, camera height, map datum, speed and course.
  - Direction: true bearing of the camera, and the target's position, bearing and
    distance (`GPSDest*`).
  - Camera: make, model, focal length and its 35 mm equivalent from the zoom, pixel
    size, orientation.
  - Text: description (target name and MMSI), software and version, and why it was
    taken.
  - A value that is not known is left out, never guessed. The reference camera does not
    report exposure time, aperture or ISO for a picture.
- Picture and details are saved, kept and deleted together, and both count towards the
  size limit.
- Limits: a size cap (default 2 GB) and an age cap (default 90 days); the oldest go
  first. Pictures marked "keep" are exempt. Stop saving when the disk is nearly full.
- Triggers: "Take picture" button; collision alert and MOB, once on arrival at the
  target and again after 30 s. Each trigger has its own setting, off by default.
- Webapp: a Pictures tab with thumbnails, details, keep, download, delete.
- Pictures can show other boats and people, and EXIF carries the own position. They stay
  on the server and are never uploaded; viewing needs the same access as the live video, deleting needs read/write.

## Open question

- A logbook entry per picture: check whether `signalk-logbook` offers a way for a
  plugin to add one without a user login. Not part of the first version.

## Test Strategy

- Unit with a temporary directory: naming, metadata, caps, keep, disk-full, path
  traversal in the download route, triggers, EXIF read back with an independent reader, missing values left out.
- Hardware: one picture through the button; check size and time to save.

## Implementation Steps

- [ ] Snapshot store with tests
- [ ] EXIF writer, with tests
- [ ] Routes and the button
- [ ] Event triggers
- [ ] Pictures tab
- [ ] SPEC, README, CHANGELOG

## Files to Create/Modify

New `src/snapshots/`, `src/alerts/`, `src/api/routes.ts`, `src/config.ts`, `src/index.ts`,
`public/`.
