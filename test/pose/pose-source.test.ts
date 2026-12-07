import { describe, expect, it } from "vitest";
import { PoseSource } from "../../src/pose/pose-source.js";
import { distance } from "../../src/geometry/earth.js";
import { boat, fakeData, leaf, NOW } from "../helpers/fake-data.js";
import { rad } from "../../src/geometry/angles.js";

const SETTINGS = { headingStaleSeconds: 5, attitudeStaleSeconds: 3 };
const POS = { latitude: 40.6, longitude: 0.6 };

function source(
  nav: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return new PoseSource(
    fakeData(boat({ navigation: nav, ...extra })),
    SETTINGS,
  );
}

describe("PoseSource", () => {
  const base = {
    position: leaf(POS, 1),
    headingTrue: leaf(rad(90), 1),
    attitude: leaf({ roll: 0.1, pitch: -0.05 }, 1),
  };

  it("reads position, true heading and attitude", () => {
    const r = source(base).read(NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pose.position).toEqual({ lat: 40.6, lon: 0.6 });
    expect(r.pose.heading).toBeCloseTo(rad(90), 9);
    expect(r.pose.roll).toBe(0.1);
    expect(r.pose.pitch).toBe(-0.05);
    expect(r.info.attitude).toBe("ok");
  });

  it("falls back to magnetic heading plus variation", () => {
    const r = source({
      position: leaf(POS),
      headingMagnetic: leaf(rad(80), 1),
      magneticVariation: leaf(rad(2)),
    }).read(NOW);
    expect(r.ok && r.pose.heading).toBeCloseTo(rad(82), 9);
  });

  it("takes magnetic heading when it is clearly newer than true", () => {
    // A derived true heading can carry the timestamp of an older input.
    const nav = {
      position: leaf(POS),
      headingTrue: leaf(rad(90), 4),
      headingMagnetic: leaf(rad(80), 0),
      magneticVariation: leaf(rad(2), 12),
    };
    const newer = source(nav).read(NOW);
    expect(newer.ok && newer.info.headingSource).toBe("magnetic");
    expect(newer.ok && newer.pose.heading).toBeCloseTo(rad(82), 9);
    const close = source({ ...nav, headingTrue: leaf(rad(90), 1) }).read(NOW);
    expect(close.ok && close.info.headingSource).toBe("true");
  });

  it("keeps true heading when there is no variation to correct magnetic", () => {
    const r = source({
      position: leaf(POS),
      headingTrue: leaf(rad(90), 4),
      headingMagnetic: leaf(rad(80), 0),
    }).read(NOW);
    expect(r.ok && r.info.headingSource).toBe("true");
  });

  it("wraps the heading into [0, 2pi)", () => {
    const r = source({
      position: leaf(POS),
      headingMagnetic: leaf(rad(359), 0),
      magneticVariation: leaf(rad(3)),
    }).read(NOW);
    expect(r.ok && r.pose.heading).toBeCloseTo(rad(2), 9);
  });

  it("advances the heading with the rate of turn", () => {
    const r = source({
      ...base,
      headingTrue: leaf(rad(90), 2),
      rateOfTurn: leaf(rad(1), 0.5), // 1 deg/s to starboard
    }).read(NOW);
    expect(r.ok && r.pose.heading).toBeCloseTo(rad(92), 6);
  });

  it("dead-reckons the position with COG and SOG", () => {
    const r = source({
      ...base,
      position: leaf(POS, 4),
      courseOverGroundTrue: leaf(0, 4),
      speedOverGround: leaf(5, 4), // 5 m/s north for 4 s
    }).read(NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(distance({ lat: 40.6, lon: 0.6 }, r.pose.position)).toBeCloseTo(
      20,
      0,
    );
    expect(r.pose.position.lat).toBeGreaterThan(40.6);
  });

  it("does not move a stationary boat", () => {
    const r = source({
      ...base,
      courseOverGroundTrue: leaf(1, 1),
      speedOverGround: leaf(0.02, 1),
    }).read(NOW);
    expect(r.ok && r.pose.position).toEqual({ lat: 40.6, lon: 0.6 });
  });

  it("drops stale or missing attitude but keeps going", () => {
    const stale = source({
      ...base,
      attitude: leaf({ roll: 1, pitch: 1 }, 10),
    }).read(NOW);
    expect(stale.ok && stale.pose.roll).toBeUndefined();
    expect(stale.ok && stale.info.attitude).toBe("stale");
    const missing = source({
      position: base.position,
      headingTrue: base.headingTrue,
    }).read(NOW);
    expect(missing.ok && missing.info.attitude).toBe("missing");
  });

  it("fails clearly when something essential is missing or old", () => {
    expect(source({ headingTrue: base.headingTrue }).read(NOW)).toEqual({
      ok: false,
      reason: "no-position",
    });
    expect(source({ position: base.position }).read(NOW)).toEqual({
      ok: false,
      reason: "no-heading",
    });
    expect(source({ ...base, headingTrue: leaf(0, 30) }).read(NOW)).toEqual({
      ok: false,
      reason: "heading-stale",
    });
    expect(source({ ...base, position: leaf(POS, 120) }).read(NOW)).toEqual({
      ok: false,
      reason: "position-stale",
    });
  });

  it("ignores a null position", () => {
    expect(source({ ...base, position: leaf(null) }).read(NOW)).toEqual({
      ok: false,
      reason: "no-position",
    });
  });

  it("reads the air height from the design data", () => {
    const s = source(base, { design: { airHeight: leaf(15) } });
    expect(s.airHeight()).toBe(15);
    expect(source(base).airHeight()).toBeUndefined();
  });
});
