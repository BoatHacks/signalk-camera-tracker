# Implementation Plan: M21 Passage album

## Overview

A picture record of a passage: a shot every so often, and one of each vessel the first
time it comes close.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §5, §8. Needs [M20](m20-event-snapshots.md).

## Approach

- Interval pictures (default every 15 minutes, off by default) of whatever the camera
  shows, only while under way (speed over ground above a threshold).
- Close vessels (default within 500 m): if the camera is idle or following the closest
  vessel, aim, wait for arrival and take one. Each vessel once per 12 hours.
- It never interrupts a user session, collision alert or MOB.
- Skip when the picture is too dark to be useful (open question: how to tell; night
  from `environment.mode` is the simple version).
- Webapp: the Pictures tab groups by day.
- A time-lapse video is out of scope: encoding is too heavy for a small server.

## Test Strategy

- Unit with an injected clock: interval, under-way check, once per vessel, no
  interruption, caps from M20.
- Test server: run against live or simulated AIS for a day and check the volume.

## Implementation Steps

- [ ] Scheduler with tests
- [ ] Settings
- [ ] Day grouping in the Pictures tab
- [ ] SPEC, README, CHANGELOG

## Files to Create/Modify

`src/snapshots/`, `src/tracker/session-manager.ts`, `src/config.ts`, `public/`.
