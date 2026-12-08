# Implementation Plan: M25 Loudhailer

## Overview

Buttons in the webapp play recorded English phrases through the camera's speaker.
Live talk may follow later.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §7; [camera findings](../camera-findings.md) ("Live audio"). Needs the talk-stream
sender of [M24](m24-spoken-warnings.md).

## Approach

- A short fixed list of phrases (for example "you are too close", "please fend off"),
  recorded like the fragments of M24 and sent over the same talk stream.
- Works on plain HTTP and on plotters.
- One phrase at a time per camera, with a short pause between repeats.
- Needs read/write access. A volume cap is set in the plugin configuration.
- Dahua only.
- Later, not planned in detail: push to talk, which browsers allow only on `https://`.

## Open questions

- Which phrases?

## Test Strategy

- Unit: phrase list, one at a time, repeat limit, permissions.
- Hardware: **only with the owner present and agreeing**.

## Implementation Steps

- [ ] Agree the phrases and record them
- [ ] Route and playback with tests
- [ ] Webapp buttons
- [ ] README, CHANGELOG

## Files to Create/Modify

`src/audio/`, `audio/`, `src/api/routes.ts`, `src/config.ts`, `public/`.
