import { describe, expect, it } from "vitest";
import { builtInViews } from "../../src/views/geometry.js";
import type { CameraLimits, Mounting } from "../../src/types.js";

const limits: CameraLimits = {
  panMin: 0,
  panMax: 355,
  tiltMin: -15,
  tiltMax: 90,
  zoomMin: 1,
  zoomMax: 4,
  hfovWide: 90,
};
const mounting = (over: Partial<Mounting> = {}): Mounting => ({
  offsetX: 0,
  offsetY: 0,
  panZero: 0,
  panSign: 1,
  orientation: "upright",
  ...over,
});
const pans = (m: Mounting, l = limits) =>
  Object.fromEntries(builtInViews(m, l, 20).map((v) => [v.id, v.pan]));

describe("built-in views", () => {
  it("offers ahead, starboard, astern and port, widest and angled down", () => {
    const views = builtInViews(mounting(), limits, 20);
    expect(views.map((v) => [v.id, v.name])).toEqual([
      ["ahead", "Ahead"],
      ["starboard", "Starboard"],
      ["astern", "Astern"],
      ["port", "Port"],
    ]);
    for (const v of views) {
      expect(v).toMatchObject({ tilt: 20, zoom: 1, reachable: true });
    }
  });

  it("follows the mounting's zero and direction", () => {
    expect(pans(mounting())).toEqual({
      ahead: 0,
      starboard: 90,
      astern: 180,
      port: 270,
    });
    // Panning the other way round.
    expect(pans(mounting({ panSign: -1 }))).toEqual({
      ahead: 0,
      starboard: 270,
      astern: 180,
      port: 90,
    });
    expect(pans(mounting({ panZero: 100 }))).toEqual({
      ahead: 100,
      starboard: 190,
      astern: 280,
      port: 10,
    });
  });

  it("looks down the other way for a camera hung upside down", () => {
    const [ahead] = builtInViews(
      mounting({ orientation: "inverted" }),
      limits,
      20,
    );
    expect(ahead!.tilt).toBe(-15);
    expect(
      builtInViews(
        mounting({ orientation: "inverted" }),
        { ...limits, tiltMin: -90 },
        20,
      )[0]!.tilt,
    ).toBe(-20);
  });

  it("keeps the angle within what the camera can do", () => {
    expect(builtInViews(mounting(), limits, 120)[0]!.tilt).toBe(90);
  });

  it("marks a direction inside the dead zone as out of reach", () => {
    const views = builtInViews(mounting(), { ...limits, panMax: 200 }, 20);
    expect(Object.fromEntries(views.map((v) => [v.id, v.reachable]))).toEqual({
      ahead: true,
      starboard: true,
      astern: true,
      port: false,
    });
  });

  it("uses the whole circle where the camera turns without stops", () => {
    const round = { ...limits, panMin: -180, panMax: 180 };
    expect(pans(mounting(), round)).toEqual({
      ahead: 0,
      starboard: 90,
      astern: -180,
      port: -90,
    });
  });
});
