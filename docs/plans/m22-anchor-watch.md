# Implementation Plan: M22 Anchor watch

**Dropped, not to be built.** Kept for reference.

## Overview

When the anchor alarm goes off, the camera looks at a reference (a shore mark or the
nearest boat) and saves pictures, so someone ashore or in bed can see whether the boat
is dragging.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §3, §5. Needs [M20](m20-event-snapshots.md) and the claim order of
[M14](m14-man-overboard.md).

## Where the alarm comes from

An anchor alarm plugin, expected to raise `notifications.navigation.anchor` and publish
`navigation.anchor.position`. **To be verified** against the plugin actually used before
any code is written.

## Approach

- Reference, in this order: a mark the user saved for this anchorage; else the nearest
  vessel that reports itself stationary; else the anchor position.
- On the alarm: aim at the reference, take a picture on arrival and every 30 s while the
  alarm lasts (at most 20).
- On clear: back to the earlier target or home.
- "Set anchor mark" button: remembers the position the camera is pointing at, from
  pan, tilt and height. Range from a shallow tilt is poor, so typing a position or
  picking a vessel is offered too.
- No light and no siren.

## Test Strategy

- Unit: reference choice, picture schedule and cap, clear, priority against MOB and
  collision alerts.
- Test server: inject the notification and anchor position.

## Implementation Steps

- [ ] Verify the anchor alarm's paths
- [ ] Anchor source and responder claim, with tests
- [ ] Reference mark: route and webapp button
- [ ] Config, SPEC, README, CHANGELOG

## Files to Create/Modify

`src/alerts/`, `src/snapshots/`, `src/api/routes.ts`, `src/config.ts`, `public/`.
