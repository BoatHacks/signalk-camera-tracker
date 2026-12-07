# Implementation Plan: M8 API layer and wiring

## Overview

Connect the trackers to Signal K: PUT handlers, REST routes, deltas, notifications, and resume after restart.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §6, §8; ARCHITECTURE §2.5, §2.6, §6.

## Approach

A `SessionManager` owns one driver and tracker per camera. Request validation, delta publishing and routes are separate small modules. Routes also offer track/stop/home so the webapp does not depend on PUT support. Camera summaries carry no address or credentials.

## Test Strategy

Unit tests with a fake driver, data tree and router. Not exercised inside a running Signal K server.

## Implementation Steps

- [x] Tests
- [x] `src/api/`, `src/tracker/session-manager.ts`, `src/index.ts`
- [ ] Try inside a Signal K server

## Files to Create/Modify

`src/api/{requests,publish,routes}.ts`, `src/tracker/{session-manager,tracker}.ts`, `src/index.ts`, `src/config.ts`.
