# Implementation plans

One plan per milestone or issue, copied from [plan-template.md](plan-template.md). Follow [IMPLEMENTATION_CHECKLIST.md](../../IMPLEMENTATION_CHECKLIST.md). There is no issue tracker yet, so milestones stand in for issues.

## Suggested milestones

✅ means built and covered by unit tests. It does not mean tried on hardware: each plan lists what is still unchecked.

Ordered so each one is testable before the next relies on it: pure logic first, hardware last.

| #   | Milestone                                                                                                                        | Mainly                               | Needs hardware?               |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------- |
| M1  | ✅ Project scaffold: package, TypeScript, Vitest, plugin skeleton, config schema                                                 | `src/index.ts`                       | No                            |
| M2  | ✅ Geometry: bearing/range, pan/tilt/zoom, dead zone, roll/pitch, mounting orientation                                           | `src/geometry/`                      | No                            |
| M3  | ✅ Pose and target sources: Signal K subscriptions, dead-reckoning, staleness, `targets.*` / `sameAs`                            | `src/pose/`, `src/targets/`          | No (fixtures)                 |
| M4  | ✅ Camera driver interface and **Dahua driver**: native API, feedback, limits                                                    | `src/camera/`                        | Yes: reference camera         |
| M5  | ✅ Tracker: state machine, control loop (absolute with dead-band), lost-to-home, safety stops                                    | `src/tracker/`                       | Simulated driver first        |
| M6  | ✅ Measure the control loop on the Dahua: command latency, the ~2 s start delay on large jumps; settle the default control style | spike, notes in SPEC §13             | Yes                           |
| M7  | ✅ **ONVIF driver**: own SOAP client, unit mapping, feedback-quality detection                                                   | `src/camera/onvif-*`                 | Yes                           |
| M8  | ✅ API layer: PUT handlers, routes, deltas, notifications                                                                        | `src/api/`                           | No                            |
| M9  | ✅ Mounting calibration (pan-zero offset, mast offset)                                                                           | `src/geometry/calibration.ts`, route | Yes                           |
| M10 | ✅ Webapp: camera list, target picker, video, controls                                                                           | `web/`                               | Yes                           |
| M11 | ✅ Freeboard plotter extension: panel, FOV cone, target marker (confirm overlay support first)                                   | `src/extension/`                     | On the boat, with approval    |
| M12 | ✅ Release: README, screenshots, changelog, npm publish                                                                          | repo root                            | No                            |
| M13 | Collision alerts: track the alerting vessel, optional camera siren ([plan](m13-collision-alerts.md))                             | `src/alerts/`                        | Siren, with the owner present |

## Open questions that gate milestones (SPEC §13)

- Overlay support in Freeboard 3.5.0: M11.
- Mounting details (mast offset, pan-zero, orientation): M9.
- Radar targets are not available for testing, so fused-target testing in M3 needs fixtures or enabling the radar plugin.
