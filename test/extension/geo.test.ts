import { describe, expect, it } from "vitest";
import {
  destination,
  overlayData,
  targetFromSelection,
} from "../../public/plotter/geo.js";

const own = { latitude: 40, longitude: 0 };

describe("overlay geometry", () => {
  it("finds the point on a bearing, also across the antimeridian", () => {
    const [lon, lat] = destination(own, 0, 1852);
    expect(lat).toBeCloseTo(40 + 1 / 60, 3);
    expect(lon).toBeCloseTo(0, 9);
    const east = destination(
      { latitude: 0, longitude: 179.999 },
      Math.PI / 2,
      1000,
    );
    expect(east[0]).toBeLessThan(-179.9);
  });

  it("draws a wedge, a line and a target for each aiming camera", () => {
    const aiming = {
      id: "mast",
      session: {
        hfov: 20,
        target: { label: "Sea Wolf", position: { lat: 40.01, lon: 0 } },
        aim: { info: { bearingTrue: 0, range: 1112 } },
      },
    };
    const idle = { id: "stern", session: { state: "idle" } };
    const { features } = overlayData([aiming, idle], own);
    expect(features.map((f) => f.id)).toEqual([
      "mast-fov",
      "mast-line",
      "mast-target",
    ]);
    const ring = (features[0]!.geometry.coordinates as number[][][])[0]!;
    expect(ring[0]).toEqual(ring.at(-1));
    expect(ring[1]![0]).toBeLessThan(0);
    expect(ring.at(-2)![0]).toBeGreaterThan(0);
    expect(features[2]!.geometry.coordinates).toEqual([0, 40.01]);
  });

  it("draws nothing without own position", () => {
    expect(overlayData([], undefined).features).toEqual([]);
  });

  it("turns a chart selection into a target", () => {
    expect(
      targetFromSelection({
        kind: "vessel",
        context: "vessels.urn:mrn:imo:mmsi:244060000",
        self: false,
      }),
    ).toEqual({ kind: "ais", id: "urn:mrn:imo:mmsi:244060000" });
    expect(
      targetFromSelection({ kind: "position", position: [1, 40] }),
    ).toEqual({
      kind: "position",
      position: { latitude: 40, longitude: 1 },
    });
    expect(
      targetFromSelection({ kind: "vessel", self: true, position: [1, 2] }),
    ).toBeUndefined();
    expect(targetFromSelection(undefined)).toBeUndefined();
  });
});
