# Implementation Plan: M14 Man overboard tracking

## Overview

When a man-overboard alarm is raised, a camera aims at the MOB position and holds it
while the boat manoeuvres, so someone can keep looking the right way.

It does not find a person: a head in the water is a few pixels at best, and the
reference camera magnifies only about 2.9x. The README and settings text must say so.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §3 (session states), §5 (inputs), §9 (configuration); ARCHITECTURE §2.5 (tracker
and session manager). Builds on [M13](m13-collision-alerts.md).

## Where the alarm comes from

Signal K server 2.38 (`POST /signalk/v2/api/notifications/mob`) raises
`notifications.mob.<id>` with state `emergency` and `value.position`, the own position
when the button was pressed. Other sources may raise a plain `notifications.mob`
without a position; then the plugin uses the own position at the moment it first sees
the alarm.

## Behaviour (proposed, to be confirmed)

| Situation                       | Behaviour                                                      |
| ------------------------------- | -------------------------------------------------------------- |
| MOB raised                      | Every opted-in camera aims at the position, over anything else |
| User presses stop, move, track  | The user wins; a "back to MOB" button stays on screen          |
| Position inside the dead zone   | `out-of-range`; resume as soon as the boat turns               |
| Several MOB alarms              | The newest                                                     |
| Alarm cleared                   | Back to the earlier target, or else the home preset            |
| An AIS-SART/MOB beacon is heard | Follow its live position instead of the fixed one              |
| Plugin restarts during an alarm | Aim at it again                                                |

Automatic claims on a camera get one order, used by later milestones too:
**MOB > collision alert > lookout round / follow closest**.

## Approach

- Extend `src/alerts/` with a MOB source and make the responder rank claims by kind,
  not only by collision-alert level.
- The target is a normal `position` target. The position is fixed: no drift estimate in
  the first version (current and wind are rarely known well enough).
- Zoom: a fixed moderate setting, not size-based, so that drift stays in the picture.
- White light: **never switched on automatically** (at the masthead it can pass for a
  navigation light). A light button appears in the webapp during the alarm.
- Needs a driver `light(on)` member for the Dahua; switched off on clear, stop and start.

## Test Strategy

- Unit: both notification shapes, every row of the table, ordering against collision
  alerts, light off on every exit path.
- Test server: raise and clear a MOB through the API.
- Hardware: aim check with a position at a known mark. The light once, with the owner
  present.

## Implementation Steps

- [x] MOB source and tests
- [x] Ranked claims in the responder
- [x] Config, published state, webapp banner and button
- [x] Light button and driver support
- [x] SPEC, README, CHANGELOG

## Built

Confirmed 2026-12-10: the table above as proposed; per-camera switch, off by default;
the extras are a spoken warning (also in quiet hours), pictures on arrival and 30 s
later, and the light button. No siren. The claim lives in the session manager, not in
the alert responder, which only waits (`blocked`) and takes the camera again
afterwards. The AIS-SART/MOB beacon row is not built. Zoom is a fixed fraction (0.25).
Not checked on hardware: aiming at a known mark, and the light.

## Files to Create/Modify

`src/alerts/`, `src/camera/driver.ts`, `dahua-driver.ts`, `src/tracker/session-manager.ts`,
`src/config.ts`, `src/types.ts`, `src/api/publish.ts`, `public/`.
