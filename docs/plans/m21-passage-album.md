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
- Daytime only: no pictures while `environment.mode` is `night`.
- Webapp: the Pictures tab groups by day.
- A time-lapse video is out of scope: encoding is too heavy for a small server.

## Test Strategy

- Unit with an injected clock: interval, under-way check, once per vessel, no
  interruption, caps from M20.
- Test server: run against live or simulated AIS for a day and check the volume.

## Implementation Steps

- [x] Scheduler with tests
- [x] Settings
- [x] Day grouping in the Pictures tab
- [x] SPEC, README, CHANGELOG

## Built

The first interval picture is taken as soon as the boat is under way, then every
interval. Vessel pictures are not limited to under way (a boat passing a mooring counts).
A vessel the camera does not reach within 30 s counts as taken. What was taken when is
kept in memory only. Not checked: a day of real traffic, to see the volume.

## Files to Create/Modify

`src/snapshots/`, `src/tracker/session-manager.ts`, `src/config.ts`, `public/`.
