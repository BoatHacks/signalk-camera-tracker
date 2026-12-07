import type { CameraLimits } from "../types.js";
import { computeAim, type AimInput } from "./aim.js";
import { wrap360, wrapPi, deg, rad } from "./angles.js";

// Mounting calibration: the user points the camera at a mark whose position is
// known, and the camera's pan reading gives the pan-zero offset. The mast's
// offset from the GPS antenna is not solved for: it barely changes the bearing
// of a distant mark and is easy to measure on board.

export interface PanZeroSolution {
  /** Suggested `mounting.panZero`, degrees 0..360. */
  panZero: number;
  /** Observed minus expected tilt, degrees; large values point to a wrong height or orientation. */
  tiltError: number;
  /** Distance to the mark, metres. */
  range: number;
}

const ANY: Pick<CameraLimits, "panMin" | "panMax" | "tiltMin" | "tiltMax"> = {
  panMin: -180,
  panMax: 180,
  tiltMin: -180,
  tiltMax: 180,
};

export function solvePanZero(
  input: AimInput,
  observed: { pan: number; tilt: number },
): PanZeroSolution {
  // With pan zero 0 and no limits, the aim's pan is the bearing in the boat frame.
  const aim = computeAim({
    ...input,
    mounting: { ...input.mounting, panZero: 0, panSign: 1 },
    limits: { ...input.limits, ...ANY },
  });
  const panZero = wrap360(observed.pan - input.mounting.panSign * aim.pan);
  return {
    // Report a value a hair under 360 as 0.
    panZero: deg(Math.abs(wrapPi(rad(panZero)))) < 1e-9 ? 0 : panZero,
    tiltError: observed.tilt - aim.tilt,
    range: aim.info.range,
  };
}
