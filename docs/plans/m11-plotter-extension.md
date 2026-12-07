# Implementation Plan: M11 Freeboard plotter extension

## Overview

Show where the cameras look on the chart and let the user point them from it.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §7; ARCHITECTURE §2.7.

## Approach

Plotter Extensions API v1: panel, button, chart action, data overlay driven by a background runtime. No build step, so a small bus client instead of bundling `signalk-plotterext-bus` (used in tests as the reference host). Pages are served by the webapp mount.

## Test Strategy

Unit tests: manifest consistency, overlay geometry, selection mapping, bus client against the reference host. **Not loaded in any Freeboard-SK**: loading it on a boat needs the user's approval, and whether that Freeboard version draws data overlays is unknown. The panel and runtime scripts have not run in a browser.

## Implementation Steps

- [x] Manifest and provider
- [x] Panel, runtime, bus client, geometry, tests
- [ ] Try in Freeboard-SK

## Files to Create/Modify

`src/extension/`, `public/plotter/`, `src/index.ts`, `src/tracker/tracker.ts`, `test/extension/`.
