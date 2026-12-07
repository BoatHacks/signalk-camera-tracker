# Implementation Plan: M13 Collision alerts

## Overview

When a collision alert is raised, a camera starts tracking the vessel that raised it
and, if configured, sounds its siren. Both are off until switched on in Plugin Config.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §3 (session states), §5 (inputs), §9 (configuration), §10.2; ARCHITECTURE §2.4
(driver), §2.5 (tracker and session manager), §9 (future considerations).

## Where alerts come from

The plugin computes no CPA/TCPA itself. It reads
`notifications.navigation.closestApproach.<target id>` on own vessel:

| Producer                                      | Levels             | Target named in        |
| --------------------------------------------- | ------------------ | ---------------------- |
| `@signalk/collision-alerts` (0.11.0 read)     | warn, alarm        | `value.data.targetRef` |
| `signalk-derived-data` CPA (deprecated, 1.48) | alert, warn, alarm | `value.other`          |

Fall back to the path suffix as a vessel id. `vessels.<id>` becomes an `ais` target,
`targets.<id>` a `fused` one. `data.tcpa` (s) and `data.cpa` (m) exist only with the
first producer. A server-managed notification also has `value.status.acknowledged`
and `.silenced`. `state: normal` or a vanished path means cleared.

**Nothing raises these unless a producer is installed and enabled.** Collision
Alerts is the producer to design for.

## Behaviour (proposed, to be confirmed)

| Situation                              | Behaviour                                                             |
| -------------------------------------- | --------------------------------------------------------------------- |
| Alert at or above the configured level | Every opted-in camera tracks that target                              |
| Camera is idle or tracking by hand     | The alert takes over; the earlier target is remembered                |
| Several alerts                         | Highest level, then shortest `tcpa`; never switch between equals      |
| User presses stop, home, move or track | The user wins until that alert clears or rises to a higher level      |
| Alert acknowledged or silenced         | Siren off; tracking continues                                         |
| Alert clears                           | Keep tracking 30 s, then the earlier target, or else the home preset  |
| Alerts again within those 30 s         | Carry on; no new siren                                                |
| Target unreachable (dead zone, tilt)   | Normal `out-of-range` handling; the siren still sounds                |
| Target has no usable position          | Normal `lost` handling                                                |
| Plugin restarts during an alert        | Treated as a new alert for tracking; automatic sessions are not saved |

## Siren

- Sounds once when a camera starts on an alert, and again only if the level rises or
  the same target returns after 5 minutes. At most one siren per camera per 30 s.
- Duration: a setting, default 3 s, 1 to 10 s. The plugin always switches it off
  itself: on the timer, on acknowledge/silence, on plugin stop and on plugin start.
- It plays the file selected on the camera (`Sound.AlarmSound`). The plugin does not
  upload files or change the selection or volume.
- It is **very loud** even at low volume settings (`docs/camera-findings.md`). A
  quieter sound means choosing a quieter file on the camera. The settings text must
  say so.
- The white light is not used: at the masthead it can pass for a navigation light.

## Camera model gating

The siren is offered only where the camera is known to have one. The driver gets two
optional members, `hasSiren()` and `siren(on)`. For now `hasSiren` is true only on the
Dahua backend with a model on a short list (`DH-SD3C405DB-GNY-A-PV`). On any other camera the setting does nothing
and the plugin status says why. Tracking works on every backend.

Gating the other model-specific behaviour (zoom table, tilt play, movement ranges)
is not part of this milestone.

## Configuration

Per camera:

| Setting                 | Default |
| ----------------------- | ------- |
| Track collision alerts  | off     |
| Sound siren on an alert | off     |

Global: lowest level that triggers (`alarm`, `warn` or `alert`; default `alarm`),
siren duration (3 s).

## Approach

- `src/alerts/alert-source.ts`: pure reading and ranking of the notification tree,
  through the same `DataApi` as the other sources.
- `src/alerts/alert-responder.ts`: the table above as a state machine over the
  session manager, polled once a second, with an injected clock. Polling matches the
  rest of the plugin and survives a producer restarting; a subscription would save
  under a second.
- The session manager marks a session as automatic or manual, so manual commands can
  override the responder and automatic sessions are not persisted.
- The published state and the webapp overlay say that a collision alert is driving
  the camera.

## Test Strategy

- Unit: both notification shapes, target id forms, ranking, every row of the
  behaviour table, siren limits, siren off on stop/start, gating.
- Fake Dahua: the on and off requests.
- Test server: either install Collision Alerts
  there, so it judges the traffic, or inject test notifications.
- Hardware siren: once, shortest duration, **only with the owner present and
  agreeing**. Check whether the siren stops by itself if the off command is lost.

## Implementation Steps

- [x] Confirm the behaviour table and defaults with the owner
- [x] SPEC §3, §5, §9, §10 and ARCHITECTURE §2 updates
- [x] Alert source
- [x] Automatic/manual sessions in the session manager
- [x] Responder (tracking only)
- [x] Driver `hasSiren` and `siren`, model gating
- [x] Siren in the responder
- [x] Config schema, published state, webapp overlay, README, CHANGELOG
- [ ] Try on a test server, then the siren on the bench

## Built

A user command dismisses every alert raised at that moment, not only the one being
followed; otherwise Stop would move the camera on to the next boat.

Unit-tested. On the reference camera only the model query and the siren's **off**
command were sent. The siren has not been sounded by the plugin, and no real alert has
reached it.

## Files to Create/Modify

- New: `src/alerts/alert-source.ts`, `src/alerts/alert-responder.ts`, their tests
- `src/camera/driver.ts`, `dahua-driver.ts`, `zoom-calibration.ts` (pass through)
- `src/tracker/session-manager.ts`, `src/config.ts`, `src/types.ts`, `src/index.ts`
- `src/api/publish.ts`, `public/app.js`
- `SPEC.md`, `ARCHITECTURE.md`, `README.md`, `CHANGELOG.md`
