# Implementation Plan: M3 Pose and target sources

## Overview

Read own-ship pose and the tracked target from the Signal K data model, check freshness and dead-reckon to "now", so the tracker always gets a current, trustworthy input or a clear reason it cannot.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §2 (staleness, own motion), §4 (Target), §5 (sources), §9 (stale defaults). ARCHITECTURE §2.1 (PoseSource), §2.2 (TargetSource).

## Approach

- A narrow `DataApi` (`getSelfPath`, `getPath`, optional `selfContext`) is what the sources depend on, so tests use a plain object tree and the real server's `app` satisfies it. The tracker polls these sources each tick; no subscriptions needed for M3.
- Signal K leaves look like `{ value, $source, timestamp }` (ISO time); `readLeaf` normalises them. Shapes were checked against the boat's server (2026-12-07).
- `PoseSource.read(now)`: position (dead-reckoned with COG/SOG), heading (`headingTrue`, else `headingMagnetic + magneticVariation`, advanced by rate of turn), attitude (dropped when stale). Fails with `no-position`, `position-stale`, `no-heading` or `heading-stale`.
- `TargetSource.read(ref, now)`: `ais` (a `vessels.*` context), `fused` (`targets.<type>:<id>` with `sameAs` to AIS), `position` (fixed). Fails with `not-found`, `lost` (null position) or `stale`. Dead-reckons moving targets within their stale window.
- `listCandidates` lists AIS vessels and fused targets with range and bearing, showing a fused target once together with its AIS vessel.

## Test Strategy

Unit tests with a fake `DataApi` built from objects shaped like the real data: fresh and stale leaves, missing paths, null positions, heading fallback, rate-of-turn advance, attitude staleness, MMSI normalisation, `sameAs` linking, candidate de-duplication. No hardware; real-data shapes only checked read-only on the boat.

## Implementation Steps

- [x] `src/signalk.ts` (DataApi, readLeaf helpers)
- [x] Tests first for pose and targets; confirm they fail
- [x] `src/pose/pose-source.ts`
- [x] `src/targets/target-source.ts`
- [x] Typecheck, test, lint

## Files to Create/Modify

`src/signalk.ts`, `src/pose/pose-source.ts`, `src/targets/target-source.ts`, `test/helpers/fake-data.ts`, `test/pose/pose-source.test.ts`, `test/targets/target-source.test.ts`.
