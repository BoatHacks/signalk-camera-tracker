# Implementation Plan: M25 Loudhailer

## Overview

Hold a button in the webapp and talk through the camera's speaker.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §7; [camera findings](../camera-findings.md) ("Live audio"). Needs the talk-stream
sender of [M24](m24-spoken-warnings.md).

## Approach

- Browser: push to talk, capture at the microphone's rate, downsample to 8 kHz, send
  short chunks to the plugin. The plugin encodes and forwards them to the camera.
- Browsers allow the microphone only on `https://` pages (or `localhost`). On plain HTTP
  show the button disabled with that reason.
- One talker per camera; at most 60 s per press; the stream closes if chunks stop.
- Needs read/write access. A volume cap is set in the plugin configuration.
- Dahua only. Not available on the oldest supported browsers if they lack the audio
  APIs; hide it there.

## Open questions

- Is this wanted without HTTPS? Playing short recorded phrases from buttons would work
  anywhere and could be the first version.
- Latency over the boat network.

## Test Strategy

- Unit: downsampling, chunk limits, one talker, time-out, permissions.
- Webapp: secure-context and permission-denied states.
- Hardware: **only with the owner present and agreeing**.

## Implementation Steps

- [ ] Decide on HTTPS or phrase buttons
- [ ] Route and session handling with tests
- [ ] Browser capture and push-to-talk button
- [ ] README, CHANGELOG

## Files to Create/Modify

`src/audio/`, `src/api/routes.ts`, `src/config.ts`, `public/`.
