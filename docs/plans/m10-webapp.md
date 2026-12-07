# Implementation Plan: M10 Webapp

## Overview

A touch-friendly page to pick a target, watch the camera and control it.

## Relevant SPEC/ARCHITECTURE Sections

SPEC §7; ARCHITECTURE §2.7.

## Approach

Plain HTML and ES modules, no build step. The picture is the plugin's snapshot proxy refreshed about once a second, so camera credentials never reach the browser. RTSP/MJPEG streaming is left out. Targets are picked from a list (or typed position); picking on the chart belongs to the Freeboard panel.

## Test Strategy

Unit tests for the helpers; the page and script run in a simulated DOM. The API was tried in a throwaway Signal K server with a fake camera; the page has not been viewed in a real browser.

## Implementation Steps

- [x] Helpers and tests
- [x] Page
- [ ] Try on a touch display

## Files to Create/Modify

`public/`, `package.json`, `eslint.config.js`, `test/web/`.
