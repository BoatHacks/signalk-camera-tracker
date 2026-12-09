import { describe, expect, it } from "vitest";
import { listWaypoints } from "../../src/targets/waypoints.js";

const point = (lon: unknown, lat: unknown) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lon, lat] },
});

describe("waypoints", () => {
  it("reads the Signal K resources as names and positions", async () => {
    const found = await listWaypoints({
      listResources: () =>
        Promise.resolve({
          a: { name: "Anchor roller", feature: point(0.6, 40.6) },
          b: { feature: point(-1.5, 38) },
        }),
    });
    expect(found).toEqual([
      { id: "a", name: "Anchor roller", position: { lat: 40.6, lon: 0.6 } },
      { id: "b", name: "Waypoint", position: { lat: 38, lon: -1.5 } },
    ]);
  });

  it("skips what is not a point, and anything damaged", async () => {
    const found = await listWaypoints({
      listResources: () =>
        Promise.resolve({
          line: {
            name: "Route",
            feature: { geometry: { type: "LineString" } },
          },
          nan: { name: "Bad", feature: point("x", 40) },
          none: null,
          ok: { name: "Fine", feature: point(1, 2) },
        }),
    });
    expect(found.map((w) => w.name)).toEqual(["Fine"]);
  });

  it("is empty where the server has no resources API, or it fails", async () => {
    expect(await listWaypoints(undefined)).toEqual([]);
    expect(
      await listWaypoints({
        listResources: () => Promise.reject(new Error("x")),
      }),
    ).toEqual([]);
  });
});
