# Implementation Plan: M1 Project scaffold

## Overview

Create the package, toolchain and an empty but loadable Signal K plugin, so every later milestone starts from a green build. No camera, geometry or Signal K data logic yet.

## Relevant SPEC/ARCHITECTURE Sections

- ARCHITECTURE §2.8 (config and persistence), §3 (data models), §4 (technology stack), §7 (file structure)
- SPEC §9 (configuration and its agreed defaults)

## Approach

- Mirror the conventions of the sibling `signalk-jukebox` project so the tooling is familiar: ESM TypeScript (`module: nodenext`, strict), Vitest, ESLint flat config with `typescript-eslint` (type-checked tier) and Prettier, Node >= 22, Apache-2.0.
- The plugin entry (`src/index.ts`) only wires lifecycle: it exposes `id`, `name`, `schema`, `start`, `stop`, reports status, and does nothing else. Later milestones hang components off `start`.
- Config handling lives in a pure module (`src/config.ts`): the JSON schema, the default values from SPEC §9, and `mergeSettings` that fills defaults and validates ranges. This is the only logic in M1 and is tested first.
- Shared types from ARCHITECTURE §3 go in `src/types.ts`, without behaviour.
- The webapp bundler is not added yet; it arrives with M10. `public/` is created with a placeholder page only if the plugin needs one to load, otherwise deferred.
- No `repository` field in `package.json` until hosting is decided (SPEC §13).

Alternative considered: starting from `signalk-onvif-followme`. Rejected in SPEC §12 (new plugin, reuse ideas only).

## Test Strategy

- Unit (Vitest): `mergeSettings` returns the SPEC §9 defaults for empty input, keeps valid overrides, rejects or clamps out-of-range values, and never mutates its input.
- Unit: the plugin factory returns an object with the required Signal K plugin shape (`id`, `name`, `schema` as a function or object, `start`, `stop`) and `start`/`stop` run against a fake `app` without throwing and set a plugin status.
- Checks: `npm run typecheck`, `npm test` (type-checks tests, then runs Vitest), `npm run build`, `npm run ci-lint` (ESLint and Prettier).
- Hardware: none needed; nothing in M1 touches a camera or the boat.

## Implementation Steps

- [x] Write this plan
- [x] `package.json`, `tsconfig.json`, `tsconfig.test.json`, `eslint.config.js`, Prettier ignore, `vitest.config.ts`, `.gitignore`
- [x] `src/types.ts` with the ARCHITECTURE §3 types
- [x] Tests first: `test/config.test.ts` and `test/plugin.test.ts`; confirm they fail
- [x] `src/config.ts` (schema, defaults, `mergeSettings`)
- [x] `src/index.ts` plugin skeleton
- [x] `npm install`, then typecheck, test, build, lint all green
- [x] Short `README.md` (what it is, status, how to develop)
- [x] Commit tests and implementation as separate commits where practical

## Files to Create/Modify

- `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.test.json`, `eslint.config.js`, `.prettierignore`, `vitest.config.ts`, `.gitignore`, `README.md`
- `src/index.ts`, `src/types.ts`, `src/config.ts`
- `test/config.test.ts`, `test/plugin.test.ts`
