# Implementation Checklist - Quick Reference

**Before implementing a feature, work through this in order.**

## Phase 1: Explore

- [ ] Read the milestone or issue fully (see `docs/plans/README.md`)
- [ ] Read the relevant sections of `SPEC.md`
- [ ] Read the relevant sections of `ARCHITECTURE.md`
- [ ] Read the existing code in the area before writing anything
- [ ] Check the open questions in `SPEC.md` §13 for anything this work depends on

## Phase 2: Plan

- [ ] Think through the approach and alternatives
- [ ] Write a short plan in `docs/plans/` from `plan-template.md`
- [ ] List test scenarios up front, including which need real hardware

## Phase 3: Test

Test first for the pure parts: geometry, calibration, the tracker state machine, target extrapolation and driver unit conversion.

- [ ] Write tests first (Vitest)
- [ ] Confirm they fail for the right reason
- [ ] Commit the tests separately from the implementation
- [ ] Test drivers against recorded ONVIF/Dahua responses in `test/fixtures/`, not a live camera

## Phase 4: Implement

- [ ] Write code to satisfy the tests and plan
- [ ] Run type check, lint and tests often, not just at the end
- [ ] If a test seems wrong, fix the test deliberately; don't loosen it to get to green
- [ ] Keep geometry free of Signal K and camera imports (ARCHITECTURE §2.3)

## Phase 5: Verify

- [ ] Check edge cases: pan dead zone, tilt limits, stale pose, lost target, null target position, heading wrap at 0/360, camera timeout
- [ ] Confirm the change matches `SPEC.md` and follows `ARCHITECTURE.md`
- [ ] Hardware check when a change affects camera behaviour (see below)
- [ ] Record in the plan or PR what was and was not exercised on real hardware

## Phase 6: Document & Commit

- [ ] Update `SPEC.md` / `ARCHITECTURE.md` if the change altered what they describe; move resolved items out of SPEC §13 into §12
- [ ] Remove temporal language from comments ("new", "recently added")
- [ ] Tests pass, code is linted and formatted
- [ ] Commit with a message that explains why, e.g. `geometry: wrap pan into camera range`

---

## Hardware and boat safety

- **Moving a real camera:** send `stop` at the end of every test, then return the camera to its known pose (the reference Dahua: preset 3) and confirm it is idle.
- **Credentials:** camera and Signal K passwords stay out of the repo, test fixtures, logs and commit messages. Scrub addresses, serials and tokens from fixtures.
- **The boat's Signal K** is read-only for development unless the user says otherwise. Never change the boat's network configuration.
- **Two plugins, one camera:** `signalk-onvif-camera` may be installed too. Don't point both plugins at the same camera during tests.

## Common Mistakes to Avoid

**Don't:**

- Jump to coding before reading `SPEC.md` and `ARCHITECTURE.md`
- Hardcode the Dahua's ranges, speeds or ONVIF mapping; read them from the camera (SPEC §12)
- Trust ONVIF `GetStatus` as true position feedback; check the driver's declared feedback quality
- Loosen a test to make it pass instead of fixing the real issue
- Leave the docs stale after a change that contradicts them

**Do:**

- Explore before planning, plan before coding
- Write the plan somewhere reviewable, even briefly
- Verify against the docs, not against memory of the task
