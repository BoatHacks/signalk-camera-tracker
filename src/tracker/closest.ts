import type { Candidate } from "../targets/target-source.js";

// "Always follow the closest vessel": which one, without swinging to and fro
// between two at similar distances.

/** Stay with a vessel at least this long while it is still there. */
const DWELL_MS = 10_000;
/** Another vessel must be this much closer: a fraction of the current range. */
const CLOSER = 0.8;

export interface Followed {
  key: string;
  since: number;
}

export const keyOf = (c: Candidate) => `${c.kind}:${c.id}`;

/** @returns the vessel to change to, or undefined to keep the current one. */
export function nextClosest(
  candidates: Candidate[],
  current: Followed | undefined,
  now: number,
): Candidate | undefined {
  const [nearest] = candidates; // listed nearest first
  if (!nearest || !current) return nearest;
  const held = candidates.find((c) => keyOf(c) === current.key);
  if (!held) return nearest;
  const stay =
    now - current.since < DWELL_MS || nearest.range > held.range * CLOSER;
  return stay ? undefined : nearest;
}
