import { describe, expect, it } from "vitest";
import { computeAim } from "../../src/geometry/aim.js";
import { cameraView, inView } from "../../src/geometry/view.js";
import { offsetPosition } from "../../src/geometry/earth.js";
import { deg, rad, wrap360 } from "../../src/geometry/angles.js";
import type { CameraLimits, Mounting } from "../../src/types.js";

const LIMITS: CameraLimits = {
  panMin: 0,
  panMax: 355,
  tiltMin: -15,
  tiltMax: 90,
  zoomMin: 1,
  zoomMax: 4,
  hfovWide: 90,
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

/** Aim at a spot, then ask what the camera looks at. */
function roundTrip(
  north: number,
  east: number,
  over: {
    heading?: number;
    roll?: number;
    pitch?: number;
    mounting?: Partial<Mounting>;
  } = {},
) {
  const mounting = { ...MOUNT, ...over.mounting };
  const own = {
    position: OWN,
    heading: over.heading ?? 0,
    ...(over.roll !== undefined && { roll: over.roll }),
    ...(over.pitch !== undefined && { pitch: over.pitch }),
  };
  const aim = computeAim({
    own,
    target: { position: offsetPosition(OWN, north, east) },
    mounting,
    cameraHeight: 15,
    limits: LIMITS,
    settings: SETTINGS,
  });
  const view = cameraView({
    own,
    mounting,
    pose: { pan: aim.pan, tilt: aim.tilt, zoom: aim.zoom },
    limits: LIMITS,
  });
  return { aim, view };
}

describe("cameraView", () => {
  it("is the inverse of aiming, for any heading, mounting and attitude", () => {
    const cases: Parameters<typeof roundTrip>[] = [
      [1000, 0],
      [200, 600],
      [-800, 300, { heading: rad(135) }],
      [500, -500, { heading: rad(350) }],
      [500, 500, { mounting: { panSign: -1, panZero: 40 } }],
      [900, -100, { mounting: { orientation: "inverted" } }],
      [700, 200, { roll: rad(8), pitch: rad(-4), heading: rad(20) }],
      [300, -400, { roll: rad(-12), pitch: rad(6), mounting: { panSign: -1 } }],
    ];
    for (const [north, east, over] of cases) {
      const { aim, view } = roundTrip(north, east, over);
      expect(aim.reachable).toBe(true);
      expect(
        Math.abs(wrap360(view.bearing - deg(aim.info.bearingTrue) + 180) - 180),
      ).toBeLessThan(0.01);
      expect(view.depression).toBeCloseTo(deg(aim.info.depression), 2);
    }
  });

  it("gives the field of view at the zoom, with the picture 16 by 9", () => {
    const view = cameraView({
      own: { position: OWN, heading: 0 },
      mounting: MOUNT,
      pose: { pan: 0, tilt: 0, zoom: 2 },
      limits: LIMITS,
    });
    expect(view.hfov).toBeCloseTo(53.13, 2);
    expect(view.vfov).toBeCloseTo(31.0, 0);
  });

  it("reads a bearing between 0 and 360", () => {
    const view = cameraView({
      own: { position: OWN, heading: rad(350) },
      mounting: MOUNT,
      pose: { pan: 30, tilt: 0, zoom: 1 },
      limits: LIMITS,
    });
    expect(view.bearing).toBeCloseTo(20, 5);
  });
});

describe("inView", () => {
  const view = { bearing: 90, depression: 20, hfov: 60, vfov: 30 };
  const at = (bearing: number, range: number, name = "x") => ({
    name,
    bearing: rad(bearing),
    range,
  });
  // 15 m up and 300 m away is 2.9 degrees below horizontal: inside 20 +- 15.
  const names = (items: ReturnType<typeof at>[], v = view) =>
    inView(v, items, 15).map((r) => r.item.name);

  it("keeps what is within half the field of view, with a margin", () => {
    expect(
      names([
        at(100, 300, "near"),
        at(121, 300, "margin"),
        at(130, 300, "outside"),
        at(50, 300, "left outside"),
      ]),
    ).toEqual(["near", "margin"]);
  });

  it("lists from left to right with the place in the picture, 0 to 1", () => {
    const found = inView(view, [at(100, 300, "b"), at(75, 300, "a")], 15);
    expect(found.map((r) => r.item.name)).toEqual(["a", "b"]);
    // tan(15 deg) / (2 tan(30 deg)) either side of the middle.
    expect(found[0]!.x).toBeCloseTo(0.5 - 0.2679 / 1.1547, 3);
    expect(found[1]!.x).toBeCloseTo(0.5 + 0.1763 / 1.1547, 3);
    for (const r of found) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x).toBeLessThanOrEqual(1);
    }
  });

  it("wraps around north", () => {
    const north = { ...view, bearing: 5 };
    expect(names([at(355, 300, "left"), at(20, 300, "right")], north)).toEqual([
      "left",
      "right",
    ]);
    expect(names([at(200, 300)], north)).toEqual([]);
  });

  it("leaves out what is above or below the picture", () => {
    // 1000 m away is 0.9 degrees below horizontal: above the picture.
    expect(names([at(90, 1000, "far"), at(90, 300, "near")])).toEqual(["near"]);
    // 10 m away is 56 degrees below horizontal: below it.
    expect(names([at(90, 10, "under")])).toEqual([]);
  });
});
