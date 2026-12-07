import { describe, expect, it } from "vitest";
import {
  angularDistance,
  deg,
  rad,
  wrap360,
  wrapPi,
} from "../../src/geometry/angles.js";

describe("angles", () => {
  it("converts between degrees and radians", () => {
    expect(rad(180)).toBeCloseTo(Math.PI, 12);
    expect(deg(Math.PI / 2)).toBeCloseTo(90, 12);
  });

  it("wraps degrees into [0, 360)", () => {
    expect(wrap360(0)).toBe(0);
    expect(wrap360(360)).toBe(0);
    expect(wrap360(370)).toBeCloseTo(10, 12);
    expect(wrap360(-10)).toBeCloseTo(350, 12);
    expect(wrap360(-720.5)).toBeCloseTo(359.5, 9);
    expect(wrap360(359.9999999)).toBeLessThan(360);
  });

  it("wraps radians into (-pi, pi]", () => {
    expect(wrapPi(0)).toBe(0);
    expect(wrapPi(Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapPi(-Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapPi(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapPi(Math.PI + 0.1)).toBeCloseTo(-Math.PI + 0.1, 12);
    expect(wrapPi(-0.5)).toBeCloseTo(-0.5, 12);
  });

  it("gives the shortest angular distance in degrees", () => {
    expect(angularDistance(10, 350)).toBeCloseTo(20, 12);
    expect(angularDistance(350, 10)).toBeCloseTo(20, 12);
    expect(angularDistance(0, 180)).toBeCloseTo(180, 12);
    expect(angularDistance(90, 90)).toBe(0);
  });
});
