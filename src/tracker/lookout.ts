import type { Candidate } from "../targets/target-source.js";

// The lookout round: which vessels a camera visits, and in what order
// (docs/plans/m19-lookout-round.md). Pure; the session manager runs the round.

export interface RoundOptions {
  /** Vessels farther away than this are left out, metres. */
  rangeMetres: number;
  /** At most this many per round. */
  max: number;
  /** Can the camera turn to it? Everything counts when absent. */
  canReach?: (c: Candidate) => boolean;
  /** Collision alerts by vessel id: higher rank is more serious. */
  alerts?: Map<string, { rank: number; tcpa?: number }>;
}

/** Vessels with an alert first, the most serious and soonest first; then by range. */
export function selectRound(
  candidates: Candidate[],
  options: RoundOptions,
): Candidate[] {
  const seen = new Set<string>();
  const alerts: Map<string, { rank: number; tcpa?: number }> =
    options.alerts ?? new Map<string, { rank: number; tcpa?: number }>();
  const rank = (c: Candidate) => alerts.get(c.id)?.rank ?? 0;
  const tcpa = (c: Candidate) => alerts.get(c.id)?.tcpa ?? Infinity;
  return candidates
    .filter((c) => {
      const key = `${c.kind}:${c.id}`;
      if (seen.has(key) || c.range > options.rangeMetres) return false;
      if (options.canReach && !options.canReach(c)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => rank(b) - rank(a) || tcpa(a) - tcpa(b) || a.range - b.range)
    .slice(0, options.max);
}
