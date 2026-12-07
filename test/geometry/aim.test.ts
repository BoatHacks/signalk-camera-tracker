import { describe, expect, it } from "vitest";
import {
  computeAim,
  hfovAtZoom,
  type AimInput,
} from "../../src/geometry/aim.js";
import { offsetPosition } from "../../src/geometry/earth.js";
import { deg, rad } from "../../src/geometry/angles.js";
import type { CameraLimits, Mounting } from "../../src/types.js";

// Limits of the reference Dahua SD3C405DB (measured), 60 degree wide end assumed.
const LIMITS: CameraLimits = {
  panMin: 0,
  panMax: 355,
  tiltMin: -15,
  tiltMax: 90,
  zoomMin: 1,
  zoomMax: 5,
  hfovWide: 60,
};
const MOUNT: Mounting = {
  offsetX: 0,
  offsetY: 0,
  panZero: 0,
  panSign: 1,
  orientation: "upright",
};
const OWN = { lat: 40, lon: 0 };
const SETTINGS = { defaultTargetSizeMetres: 10, zoomFillFraction: 0.3 };

function aim(over: Partial<AimInput> & { north?: number; east?: number } = {}) {
  const { north = 1000, east = 0, ...rest } = over;
  const input: AimInput = {
    own: { position: OWN, heading: 0 },
    target: { position: offsetPosition(OWN, north, east) },
    mounting: MOUNT,
    cameraHeight: 15,
    limits: LIMITS,
    settings: SETTINGS,
    ...rest,
  };
  return computeAim(input);
}

describe("pan", () => {
  it("is 0 for a target dead ahead with panZero 0", () => {
    const a = aim();
    expect(a.pan).toBeCloseTo(0, 1);
    expect(a.reachable).toBe(true);
    expect(a.reason).toBeUndefined();
    expect(a.info.range).toBeCloseTo(1000, 0);
  });

  it("follows the relative bearing, positive to starboard", () => {
    expect(aim({ north: 0, east: 1000 }).pan).toBeCloseTo(90, 0);
    expect(aim({ north: -1000, east: 0 }).pan).toBeCloseTo(180, 0);
    expect(aim({ north: 0, east: -1000 }).pan).toBeCloseTo(270, 0);
  });

  it("subtracts own heading", () => {
    const heading = rad(90);
    expect(aim({ own: { position: OWN, heading } }).pan).toBeCloseTo(270, 0);
    expect(
      aim({ own: { position: OWN, heading }, north: 0, east: 1000 }).pan,
    ).toBeCloseTo(0, 0);
  });

  it("applies panZero and panSign", () => {
    expect(aim({ mounting: { ...MOUNT, panZero: 180 } }).pan).toBeCloseTo(
      180,
      0,
    );
    expect(
      aim({ mounting: { ...MOUNT, panSign: -1 }, north: 0, east: 1000 }).pan,
    ).toBeCloseTo(270, 0);
  });

  it("reports the true bearing and bow-relative bearing", () => {
    const a = aim({ own: { position: OWN, heading: rad(90) } });
    expect(deg(a.info.bearingTrue)).toBeCloseTo(0, 0);
    expect(deg(a.info.relativeBearing)).toBeCloseTo(-90, 0);
  });
});

describe("camera offset", () => {
  it("shortens the range for a camera forward of the GPS antenna", () => {
    const a = aim({ mounting: { ...MOUNT, offsetX: 10 } });
    expect(a.info.range).toBeCloseTo(990, 0);
  });

  it("rotates the offset with heading", () => {
    // Heading east: forward is east, so a camera 10 m forward is 10 m east.
    const a = aim({
      own: { position: OWN, heading: rad(90) },
      mounting: { ...MOUNT, offsetX: 10 },
      north: 0,
      east: 1000,
    });
    expect(a.info.range).toBeCloseTo(990, 0);
    // Starboard offset with heading north: 10 m east.
    const b = aim({
      mounting: { ...MOUNT, offsetY: 10 },
      north: 0,
      east: 1000,
    });
    expect(b.info.range).toBeCloseTo(990, 0);
  });
});

describe("tilt", () => {
  it("is the depression angle from the camera height", () => {
    const a = aim();
    expect(deg(a.info.depression)).toBeCloseTo(0.863, 2);
    expect(a.tilt).toBeCloseTo(0.863, 2);
  });

  it("matches the horizon dip at the horizon distance", () => {
    // Dip of the horizon from 15 m is about 0.11 degrees plus refraction ~ 0.10.
    const range = Math.sqrt(2 * 15 * 6371008.8 * (7 / 6));
    const a = aim({ north: range });
    expect(a.tilt).toBeGreaterThan(0.1);
    expect(a.tilt).toBeLessThan(0.25);
  });

  it("looks above the horizon for a target higher than the camera", () => {
    const a = aim({
      target: { position: offsetPosition(OWN, 1000, 0), height: 50 },
    });
    expect(deg(a.info.depression)).toBeLessThan(0);
    expect(a.reachable).toBe(true);
  });

  it("is unreachable and clamped above the upward limit", () => {
    const a = aim({
      target: { position: offsetPosition(OWN, 1000, 0), height: 500 },
    });
    expect(a.reachable).toBe(false);
    expect(a.reason).toBe("tilt-limit");
    expect(a.tilt).toBe(-15);
  });

  it("is unreachable and clamped for an inverted mount close to the camera", () => {
    const a = aim({
      mounting: { ...MOUNT, orientation: "inverted" },
      north: 1000,
    });
    // Inverted tilt is the negative of the depression: -0.86, still inside the limits.
    expect(a.tilt).toBeCloseTo(-0.863, 2);
    expect(a.reachable).toBe(true);
    const near = aim({
      mounting: { ...MOUNT, orientation: "inverted" },
      north: 5,
    });
    expect(near.reachable).toBe(false);
    expect(near.reason).toBe("tilt-limit");
    expect(near.tilt).toBe(-15);
  });

  it("stays finite when the target is on top of the camera", () => {
    const a = aim({ north: 0, east: 0 });
    for (const v of [a.pan, a.tilt, a.zoom, a.info.range]) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe("boat attitude", () => {
  it("shifts tilt by the roll angle for a target abeam", () => {
    // Heeling 10 degrees to starboard lifts the starboard side, in the camera's view.
    const a = aim({
      own: { position: OWN, heading: 0, roll: rad(10), pitch: 0 },
      north: 0,
      east: 1000,
    });
    expect(a.tilt).toBeCloseTo(0.863 - 10, 1);
    expect(a.pan).toBeCloseTo(90, 0);
  });

  it("shifts tilt by the pitch angle for a target ahead", () => {
    const a = aim({
      own: { position: OWN, heading: 0, roll: 0, pitch: rad(5) },
    });
    expect(a.tilt).toBeCloseTo(0.863 + 5, 1);
  });

  it("treats missing attitude as level", () => {
    const level = aim({
      own: { position: OWN, heading: 0, roll: 0, pitch: 0 },
    });
    const missing = aim({ own: { position: OWN, heading: 0 } });
    expect(missing.tilt).toBeCloseTo(level.tilt, 9);
    expect(missing.pan).toBeCloseTo(level.pan, 9);
  });
});

describe("reachability", () => {
  it("flags the pan dead zone and clamps to the nearer edge", () => {
    // Pan 356: between panMax (355) and 360 (= panMin 0); nearer to 355.
    const near355 = aim({ mounting: { ...MOUNT, panZero: 356 } });
    expect(near355.reachable).toBe(false);
    expect(near355.reason).toBe("pan-dead-zone");
    expect(near355.pan).toBe(355);
    const near0 = aim({ mounting: { ...MOUNT, panZero: 358.5 } });
    expect(near0.reason).toBe("pan-dead-zone");
    expect(near0.pan).toBe(0);
  });

  it("treats a tiny miss into the dead zone as reachable", () => {
    const a = aim({ mounting: { ...MOUNT, panZero: 359.9 } });
    expect(a.reachable).toBe(true);
    expect(a.pan).toBe(0);
    const b = aim({ mounting: { ...MOUNT, panZero: 355.1 } });
    expect(b.reachable).toBe(true);
    expect(b.pan).toBe(355);
  });

  it("has no dead zone for a continuous-pan camera", () => {
    const limits = { ...LIMITS, panMin: 0, panMax: 360 };
    const a = aim({ limits, mounting: { ...MOUNT, panZero: 358.5 } });
    expect(a.reachable).toBe(true);
    expect(a.pan).toBeCloseTo(358.5, 1);
  });
});

describe("zoom", () => {
  it("zooms in on a small distant target, up to the camera maximum", () => {
    expect(aim().zoom).toBe(5);
  });

  it("zooms so a large target fills the set fraction of the frame", () => {
    const a = aim({
      target: { position: offsetPosition(OWN, 1000, 0), length: 200 },
    });
    // 200 m at 1 km spans 11.42 degrees; needed field of view 38.1 degrees.
    expect(a.zoom).toBeCloseTo(1.67, 1);
    const hfov = hfovAtZoom(LIMITS, a.zoom);
    const spanned = 2 * Math.atan(100 / 1000);
    expect(deg(spanned) / hfov).toBeCloseTo(0.3, 2);
  });

  it("never goes below the minimum zoom", () => {
    const a = aim({
      target: { position: offsetPosition(OWN, 100, 0), length: 300 },
    });
    expect(a.zoom).toBe(1);
  });

  it("uses the default size when the length is unknown", () => {
    const a = aim({ north: 100 });
    // 10 m at 100 m spans 5.72 degrees; needed 19.1; zoom = tan(30)/tan(9.55) = 3.4.
    expect(a.zoom).toBeCloseTo(3.43, 1);
  });
});

describe("hfovAtZoom", () => {
  it("equals the wide field of view at minimum zoom and narrows with zoom", () => {
    expect(hfovAtZoom(LIMITS, 1)).toBeCloseTo(60, 9);
    expect(hfovAtZoom(LIMITS, 2)).toBeCloseTo(
      deg(2 * Math.atan(Math.tan(rad(30)) / 2)),
      9,
    );
    expect(hfovAtZoom(LIMITS, 5)).toBeLessThan(hfovAtZoom(LIMITS, 2));
  });
});
