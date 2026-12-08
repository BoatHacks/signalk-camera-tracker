# Implementation Plan: M24 Spoken warnings

## Overview

Announce events through the camera's speaker, for example "vessel, port bow, 300
metres", as a calmer alternative to the siren.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §3.4, §9; ARCHITECTURE §2.4;
[camera findings](../camera-findings.md) ("Speaker", "Live audio").

## Approach

- Send G.711A over the Dahua talk stream, as documented in the findings. Dahua only,
  gated by model like the siren.
- Compose sentences from short recorded fragments (words, directions, numbers) shipped
  with the plugin. No speech engine: it is too heavy for a small server. The voice and
  its licence must allow redistribution.
- Triggers: collision alert and, if built, anchor drag and MOB. Per camera, **off by
  default**, with a volume setting and quiet hours.
- One announcement per event and level; never two at once; silenced on acknowledge.
- Siren and speech on the same camera: the siren wins.
- Language: English first; fragments are per language.

## Open questions

- How loud and intelligible is it from the masthead, with wind and engine noise? Try
  this before building the rest.
- Does the camera speaker face a useful direction once mounted?

## Test Strategy

- Unit: sentence composition, A-law encoding, DHAV framing and pacing, limits.
- Fake server for the RTSP exchange.
- Hardware: at low volume, **only with the owner present and agreeing**.

## Implementation Steps

- [ ] Audibility trial from the intended position
- [ ] Talk-stream sender with tests
- [ ] Fragments and composer
- [ ] Triggers, config, README, CHANGELOG

## Files to Create/Modify

New `src/audio/`, `audio/` (fragments), `src/camera/`, `src/alerts/`, `src/config.ts`,
`package.json`.
