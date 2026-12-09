# Implementation Plan: M15 Tap the chart to aim

**Dropped, not to be built as a separate feature.** Kept for reference. Choosing a vessel
or a point on the chart works through the extension's "Point camera here" action.

## Overview

In Freeboard-SK, a single tap on the chart points the camera at that spot. Today this
takes the "Point camera here" chart action, which has not been tried in Freeboard yet.

Correcting the aim by tapping the video was considered and dropped.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §7; ARCHITECTURE §2.7. Builds on [M11](m11-plotter-extension.md).

## Approach

- An "Aim by tap" button in the Freeboard panel. While it is on, each tap on the chart
  tracks that position with the selected camera; a second press switches it off. A tap
  only moves the camera while the button is on.
- Use the plotter extension API's `map.pick` (answer: `map.picked`, abort:
  `map.cancelPick`), re-armed after each tap.
- If the host does not offer `map.pick`, hide the button; the chart action stays.
- A tap is a user command: it ends follow-closest and overrides alerts, as picking a
  target does.
- Switch the mode off when the panel closes.

## Open questions

- Does the Freeboard-SK version in use support `map.pick`? Check before building.

## Test Strategy

- Unit against the reference host in `signalk-plotterext-bus`: pick, re-arm, cancel,
  host without support.
- Try it in Freeboard-SK, including the existing chart action.

## Implementation Steps

- [ ] Check `map.pick` support in Freeboard-SK
- [ ] Pick handling in the panel, with tests
- [ ] Manifest, README, CHANGELOG

## Files to Create/Modify

`public/plotter/`, `src/extension/plotter-extension.ts`, `test/extension/`.
