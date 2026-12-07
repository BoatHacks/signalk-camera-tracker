import { describe, expect, it } from "vitest";
import {
  formatAge,
  formatBearing,
  formatRange,
  jogVector,
  parseLatLon,
  positionTarget,
  waypointList,
} from "../../public/lib.js";

describe("webapp helpers", () => {
  it("formats range, bearing and age", () => {
    expect(formatRange(250)).toBe("250 m");
    expect(formatRange(3704)).toBe("2.00 nm");
    expect(formatBearing(Math.PI / 2)).toBe("090°");
    expect(formatBearing(-0.001)).toBe("000°");
    expect(formatAge(4_000)).toBe("4 s");
    expect(formatAge(200_000)).toBe("3 min");
  });

  it("turns a pad direction into a velocity", () => {
    expect(jogVector("left", 0.5)).toEqual({ pan: -0.5, tilt: 0 });
    expect(jogVector("up", 1)).toEqual({ pan: 0, tilt: -1 });
    expect(jogVector("right", 1, -1)).toEqual({ pan: -1, tilt: 0 });
  });

  it("reads a position and refuses nonsense", () => {
    expect(parseLatLon("40.5", " -1.25 ")).toEqual({
      latitude: 40.5,
      longitude: -1.25,
    });
    expect(parseLatLon("40,5", "1")).toEqual({ latitude: 40.5, longitude: 1 });
    expect(parseLatLon("", "1")).toBeUndefined();
    expect(parseLatLon("95", "1")).toBeUndefined();
    expect(positionTarget({ latitude: 1, longitude: 2 })).toEqual({
      kind: "position",
      position: { latitude: 1, longitude: 2 },
    });
  });
});

describe("waypointList", () => {
  const point = (coordinates: unknown, name?: string) => ({
    ...(name && { name }),
    feature: { geometry: { type: "Point", coordinates } },
  });

  it("reads Signal K waypoint resources, sorted by name", () => {
    expect(
      waypointList({
        b: point([0.7, 40.7], "Reef"),
        a: point([0.6, 40.6], "Buoy"),
        c: point([0.5, 40.5]),
        d: point("junk", "Broken"),
        e: null,
      }),
    ).toEqual([
      { name: "Buoy", latitude: 40.6, longitude: 0.6 },
      { name: "Reef", latitude: 40.7, longitude: 0.7 },
      { name: "Waypoint", latitude: 40.5, longitude: 0.5 },
    ]);
    expect(waypointList(undefined)).toEqual([]);
  });

  it("carries the name into the target", () => {
    const position = { latitude: 1, longitude: 2 };
    expect(positionTarget(position, "Buoy")).toEqual({
      kind: "position",
      position,
      name: "Buoy",
    });
  });
});
