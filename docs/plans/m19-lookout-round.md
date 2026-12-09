# Implementation Plan: M19 Lookout round

## Overview

The camera visits the nearby vessels in turn, so one camera keeps an eye on several.
This is the "several targets per camera" item of SPEC §10.2.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §3.3 (following the closest vessel), §10.2; ARCHITECTURE §9.

## Approach

- A third automatic mode beside "follow closest"; only one of the two can be on.
- Each stop: track for a dwell time (default 10 s, counted from arrival).
- Vessels: within a range limit (default 3 nm), reachable by the camera, with a fresh
  position. At most eight per round.
- Order: collision-alert level and CPA/TCPA where a notification provides them, else
  range. Each vessel once per round.
- The list is refreshed between rounds, not during one.
- Any user command pauses it, as with follow-closest. Collision alerts and MOB take
  over and the round resumes afterwards.
- No vessels: go home and wait.

## Test Strategy

- Unit with an injected clock: order, dwell from arrival, vessel lost mid-round,
  pause and resume, alert pre-emption, empty list.
- Hardware: one round with simulated positions; judge whether the slews are tolerable.

## Implementation Steps

- [x] Round selection as a pure function, with tests
- [x] Mode in the session manager
- [x] Setting, route, webapp toggle and "next" button
- [x] SPEC, README, CHANGELOG

## Built

Reachability looks at the pan only (the vessel's bearing against the camera's turning
range). A vessel the camera cannot acquire within 30 s is skipped. The collision-alert
order uses the alert level and then the time to the closest approach where the producer
gives one. Not checked on hardware beyond the tests: how the slews feel.

## Files to Create/Modify

`src/tracker/`, `src/config.ts`, `src/types.ts`, `src/api/routes.ts`, `public/`.
