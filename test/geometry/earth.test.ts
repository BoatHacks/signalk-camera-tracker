import { describe, expect, it } from "vitest";
import {
  distance,
  initialBearing,
  offsetPosition,
} from "../../src/geometry/earth.js";
import { rad } from "../../src/geometry/angles.js";

describe("distance", () => {
  it("is 111.2 km per degree of latitude", () => {
    expect(distance({ lat: 40, lon: 0 }, { lat: 41, lon: 0 })).toBeCloseTo(
      111195,
      -2,
    );
  });

  it("shrinks east-west distance with latitude", () => {
    const eq = distance({ lat: 0, lon: 0 }, { lat: 0, lon: 1 });
    const at60 = distance({ lat: 60, lon: 0 }, { lat: 60, lon: 1 });
    expect(eq).toBeCloseTo(111195, -2);
    expect(at60 / eq).toBeCloseTo(0.5, 2);
  });

  it("is zero for identical points and symmetric otherwise", () => {
    const a = { lat: 40.6, lon: 0.6 };
    const b = { lat: 40.7, lon: 0.9 };
    expect(distance(a, a)).toBe(0);
    expect(distance(a, b)).toBeCloseTo(distance(b, a), 6);
  });

  it("handles the antimeridian", () => {
    expect(
      distance({ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 }),
    ).toBeCloseTo(111195, -2);
  });
});

describe("initialBearing", () => {
  const p = { lat: 40, lon: 5 };
  it("points along the compass axes", () => {
    expect(initialBearing(p, { lat: 41, lon: 5 })).toBeCloseTo(0, 6);
    expect(initialBearing(p, { lat: 39, lon: 5 })).toBeCloseTo(Math.PI, 6);
    expect(initialBearing(p, { lat: 40, lon: 6 })).toBeCloseTo(rad(89.6), 1);
    expect(initialBearing(p, { lat: 40, lon: 4 })).toBeGreaterThan(Math.PI);
  });

  it("returns radians in [0, 2pi)", () => {
    for (const lon of [-170, -90, 0, 90, 170]) {
      const b = initialBearing({ lat: 10, lon: 0 }, { lat: 20, lon });
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(2 * Math.PI);
    }
  });
});

describe("offsetPosition", () => {
  it("moves by metres north and east", () => {
    const p = offsetPosition({ lat: 40, lon: 0 }, 1000, 0);
    expect(distance({ lat: 40, lon: 0 }, p)).toBeCloseTo(1000, 1);
    expect(initialBearing({ lat: 40, lon: 0 }, p)).toBeCloseTo(0, 6);
    const q = offsetPosition({ lat: 40, lon: 0 }, 0, 1000);
    expect(distance({ lat: 40, lon: 0 }, q)).toBeCloseTo(1000, 0);
    expect(initialBearing({ lat: 40, lon: 0 }, q)).toBeCloseTo(Math.PI / 2, 2);
  });

  it("returns the same point for a zero offset", () => {
    expect(offsetPosition({ lat: 12, lon: 34 }, 0, 0)).toEqual({
      lat: 12,
      lon: 34,
    });
  });
});
