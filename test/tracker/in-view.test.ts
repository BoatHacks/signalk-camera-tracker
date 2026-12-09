import { describe, expect, it } from "vitest";
import { UnavailableError } from "../../src/tracker/session-manager.js";
import { offsetPosition } from "../../src/geometry/earth.js";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, SHIP } from "../helpers/fake-manager.js";

const OWN = { lat: 40.6, lon: 0.6 };
const point = (p: { lat: number; lon: number }) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [p.lon, p.lat] },
});

/** Own ship heading north; the ship is 1000 m east. */
function setup(pan: number, waypoints: Record<string, unknown> = {}) {
  const made = makeManager({
    waypoints: { listResources: () => Promise.resolve(waypoints) },
  });
  made.drivers.get("mast")!.current = { pan, tilt: 0, zoom: 1, moving: false };
  return made;
}

describe("what the camera looks at", () => {
  it("lists the vessels in view, with where they are in the picture", async () => {
    const { manager } = setup(90);
    const found = await manager.inView("mast");
    expect(found.hfov).toBeCloseTo(60, 5);
    expect(found.centre.bearing).toBeCloseTo(Math.PI / 2, 3);
    expect(found.items).toHaveLength(1);
    expect(found.items[0]).toMatchObject({
      kind: "ais",
      id: SHIP,
      label: "Sea Wolf",
    });
    expect(found.items[0]!.range).toBeCloseTo(1000, -1);
    expect(found.items[0]!.x).toBeCloseTo(0.5, 2);
  });

  it("lists nothing when the camera looks elsewhere", async () => {
    const { manager } = setup(270);
    expect((await manager.inView("mast")).items).toEqual([]);
  });

  it("includes the waypoints in view, from left to right", async () => {
    const left = offsetPosition(OWN, 100, 800);
    const right = offsetPosition(OWN, -200, 800);
    const { manager } = setup(90, {
      a: { name: "Mark", feature: point(right) },
      b: { name: "Buoy", feature: point(left) },
    });
    const found = await manager.inView("mast");
    expect(found.items.map((i) => i.label)).toEqual([
      "Buoy",
      "Sea Wolf",
      "Mark",
    ]);
    expect(found.items.map((i) => i.kind)).toEqual([
      "position",
      "ais",
      "position",
    ]);
    // A waypoint is tracked as a position.
    expect(found.items[0]).toMatchObject({ position: left });
  });

  it("follows the camera's zoom", async () => {
    const { manager, drivers } = setup(90);
    drivers.get("mast")!.current.zoom = 3;
    expect((await manager.inView("mast")).hfov).toBeCloseTo(
      (2 * (Math.atan(Math.tan(Math.PI / 6) / 3) * 180)) / Math.PI,
      3,
    );
  });

  it("says so when own position is too old", async () => {
    const { manager } = makeManager({ now: () => NOW + 3_600_000 });
    await expect(manager.inView("mast")).rejects.toThrow(UnavailableError);
  });
});
