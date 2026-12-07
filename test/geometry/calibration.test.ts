import { describe, expect, it } from "vitest";
import { solvePanZero } from "../../src/geometry/calibration.js";
import { computeAim, type AimInput } from "../../src/geometry/aim.js";
import { offsetPosition } from "../../src/geometry/earth.js";

const OWN = { lat: 40.6, lon: 0.6 };
const limits = {
  panMin: 0,
  panMax: 355,
  tiltMin: -15,
  tiltMax: 90,
  zoomMin: 1,
  zoomMax: 4,
  hfovWide: 60,
};

function input(panSign: 1 | -1, panZero: number): AimInput {
  return {
    own: { position: OWN, heading: 1.1, roll: 0.08, pitch: -0.03 },
    target: { position: offsetPosition(OWN, 300, -400) },
    mounting: {
      offsetX: 2,
      offsetY: -1,
      panZero,
      panSign,
      orientation: "upright",
    },
    cameraHeight: 15,
    limits,
    settings: { defaultTargetSizeMetres: 10, zoomFillFraction: 0.3 },
  };
}

describe("solvePanZero", () => {
  it("recovers the pan zero from where the camera points at a known mark", () => {
    for (const panSign of [1, -1] as const) {
      for (const panZero of [0, 137, 300]) {
        const truth = input(panSign, panZero);
        const aim = computeAim(truth);
        if (!aim.reachable) continue;
        const result = solvePanZero(
          { ...truth, mounting: { ...truth.mounting, panZero: 42 } },
          { pan: aim.pan, tilt: aim.tilt },
        );
        expect(result.panZero).toBeCloseTo(panZero, 6);
        expect(result.tiltError).toBeCloseTo(0, 6);
        expect(result.range).toBeCloseTo(aim.info.range, 6);
      }
    }
  });

  it("reports how far the tilt is off", () => {
    const truth = input(1, 100);
    const aim = computeAim(truth);
    const result = solvePanZero(truth, { pan: aim.pan, tilt: aim.tilt + 2 });
    expect(result.tiltError).toBeCloseTo(2, 6);
  });
});
