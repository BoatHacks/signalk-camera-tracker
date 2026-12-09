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

## Phrases

Agreed 2026-12-09, worded after the IMO Standard Marine Communication Phrases (message
markers; "keep clear", "running into danger"), with ATTENTION in place of INSTRUCTION.

No marker: "This situation is being recorded on video."

ATTENTION: "Reduce your speed." / "Alter course to starboard." / "Fend off."

WARNING: "You are too close. Keep clear." / "Keep your distance." / "Keep clear of
this vessel." / "You are being recorded. Leave the area." / "You are running into
danger. Risk of collision." / "It is dangerous to anchor in your present position."

The voice is Piper, run once on the owner's Wyoming container; its licence is to be
checked before the files ship.

## Open questions

- None on the phrases.

## Test Strategy

- Unit: phrase list, one at a time, repeat limit, permissions.
- Hardware: **only with the owner present and agreeing**.

## Implementation Steps

- [x] Agree the phrases (recording waits for the voice)
- [x] Route and playback with tests
- [x] Webapp buttons
- [x] README, CHANGELOG

## Built

Voice: espeak-ng (en-gb RP, 140 words a minute), made by `scripts/generate-audio.sh`;
Piper stays an option once the owner's container can be reached. The volume is one
setting per camera, which is also the cap. Repeats: one at a time and a one-second
pause, nothing more. Not checked on hardware: the phrases themselves on the camera
(only a test tone was).

## Files to Create/Modify

`src/audio/`, `audio/`, `src/api/routes.ts`, `src/config.ts`, `public/`.
