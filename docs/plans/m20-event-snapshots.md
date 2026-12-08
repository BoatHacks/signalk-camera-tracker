# Implementation Plan: M20 Event snapshots

## Overview

Save a picture when something happens (collision alert, MOB, a button press), with the
time, own position and target recorded. Later milestones use the same store. To be built
early.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §8 (persistence), §10.2; ARCHITECTURE §9.

## Approach

- Store under the plugin's data directory: `snapshots/<date>/<time>-<camera>.jpg`, one
  self-contained file per picture.
- The details are JSON in the picture's EXIF `UserComment`:
  - why it was taken, camera, pose, range and bearing;
  - own navigation data: every value under `navigation` of own vessel, with its time
    and source;
  - target info: id, name, MMSI, call sign, type, size, destination and its
    `navigation` values, as far as Signal K has them.
- No export of the Signal K data tree beyond that.
- EXIF must fit in one 64 kB JPEG segment. Own `navigation` on a well-equipped boat
  measured 12 kB with all its metadata. Should the JSON ever not fit, drop sources and
  times first and say so in it.
- Non-ASCII characters are written as JSON `\u` escapes, so every EXIF reader shows the
  comment correctly.
- Every picture gets EXIF written by the plugin; the reference camera's JPEGs carry
  none.
  - Time: original and digitised time with milliseconds and UTC offset; GPS date and
    time.
  - Position: own latitude, longitude, camera height, map datum, speed and course.
  - Direction: true bearing of the camera, and the target's position, bearing and
    distance (`GPSDest*`).
  - Camera: make, model, focal length and its 35 mm equivalent from the zoom, pixel
    size, orientation.
  - Lens (`LensMake`, `LensModel`, `LensSpecification`), for models whose datasheet is
    known. Their focal length is interpolated between the lens's two ends; the aperture
    used is not known and left out.
  - Text: description (target name and MMSI), software and version, and why it was
    taken.
  - A value that is not known is left out, never guessed. The reference camera does not
    report exposure time, aperture or ISO for a picture.
- Which pictures are marked "keep" is noted in an index file, not in the picture.
- Limits: a size cap (default 2 GB) and an age cap (default 90 days); the oldest go
  first. Pictures marked "keep" are exempt. Stop saving when the disk is nearly full.
- Triggers: "Take picture" button; collision alert and MOB, once on arrival at the
  target and again after 30 s. Each trigger has its own setting, off by default.
- Webapp: a Pictures tab with thumbnails, details, keep, download, delete.
- Pictures can show other boats and people, and EXIF carries the own position and
  navigation data, which go along when a picture is shared. They stay
  on the server and are never uploaded; viewing needs the same access as the live video, deleting needs read/write.

## Open question

- A logbook entry per picture: check whether `signalk-logbook` offers a way for a
  plugin to add one without a user login. Not part of the first version.

## Test Strategy

- Unit with a temporary directory: naming, metadata, caps, keep, disk-full, path
  traversal in the download route, triggers, EXIF read back with a separately written
  reader, missing values left out, the comment's
  JSON read back, and the size fallback.
- Hardware: one picture through the button; check size and time to save.

## Implementation Steps

- [x] Snapshot store with tests
- [x] EXIF writer, with tests
- [x] Routes and the button
- [x] Event triggers
- [x] Pictures tab
- [x] SPEC, README, CHANGELOG

## Built

The button and the collision-alert trigger; the man-overboard trigger comes with
[M14](m14-man-overboard.md). The tab has no separate thumbnails: it loads the full
pictures, twelve at a time. A picture taken with the reference camera was read back with
another EXIF library. Not checked: the button against a running server (it needs a
login) and an alert from a real producer.

## Files to Create/Modify

New `src/snapshots/`, `src/alerts/`, `src/api/routes.ts`, `src/config.ts`, `src/index.ts`,
`public/`.
