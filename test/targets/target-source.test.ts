import { describe, expect, it } from "vitest";
import {
  TargetSource,
  normaliseAisId,
} from "../../src/targets/target-source.js";
import { distance } from "../../src/geometry/earth.js";
import { fakeData, leaf, NOW } from "../helpers/fake-data.js";

const SETTINGS = {
  aisStaleSeconds: 600,
  fusedStaleSeconds: 10,
  targetListRangeMetres: 20_000,
};
const OWN = { latitude: 40.6, longitude: 0.6 };
const SELF = "urn:mrn:imo:mmsi:111111111";
const SHIP = "urn:mrn:imo:mmsi:244060000";

function ais(over: Record<string, unknown> = {}) {
  return {
    mmsi: "244060000",
    name: "Sea Wolf",
    navigation: {
      position: leaf({ latitude: 40.62, longitude: 0.6 }, 20),
      courseOverGroundTrue: leaf(0, 20),
      speedOverGround: leaf(5, 20),
    },
    design: { length: leaf({ overall: 31 }) },
    ...over,
  };
}

function data(extra: Record<string, unknown> = {}, vessel = ais()) {
  return fakeData({
    vessels: {
      [SELF]: { navigation: { position: leaf(OWN) } },
      [SHIP]: vessel,
    },
    ...extra,
  });
}

describe("normaliseAisId", () => {
  it("accepts a bare MMSI, a urn and a full context", () => {
    expect(normaliseAisId("244060000")).toBe(SHIP);
    expect(normaliseAisId(SHIP)).toBe(SHIP);
    expect(normaliseAisId(`vessels.${SHIP}`)).toBe(SHIP);
  });
});

describe("TargetSource ais", () => {
  it("reads position, length and name", () => {
    const r = new TargetSource(data(), SETTINGS).read(
      { kind: "ais", id: "244060000" },
      NOW,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.target.length).toBe(31);
    expect(r.target.label).toBe("Sea Wolf");
    expect(r.target.kind).toBe("ais");
  });

  it("dead-reckons a moving vessel to now", () => {
    const r = new TargetSource(data(), SETTINGS).read(
      { kind: "ais", id: SHIP },
      NOW,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // 5 m/s north for 20 s = 100 m beyond the reported position.
    const reported = { lat: 40.62, lon: 0.6 };
    expect(distance(reported, r.target.position)).toBeCloseTo(100, 0);
    expect(r.target.position.lat).toBeGreaterThan(40.62);
  });

  it("does not move a vessel that is stationary or has no motion data", () => {
    const still = ais({
      navigation: { position: leaf({ latitude: 40.62, longitude: 0.6 }, 20) },
    });
    const r = new TargetSource(data({}, still), SETTINGS).read(
      { kind: "ais", id: SHIP },
      NOW,
    );
    expect(r.ok && r.target.position).toEqual({ lat: 40.62, lon: 0.6 });
  });

  it("reports unknown vessels, null positions and stale reports", () => {
    const src = (d = data()) => new TargetSource(d, SETTINGS);
    expect(src().read({ kind: "ais", id: "999" }, NOW)).toEqual({
      ok: false,
      reason: "not-found",
    });
    const lost = ais({ navigation: { position: leaf(null, 5) } });
    expect(src(data({}, lost)).read({ kind: "ais", id: SHIP }, NOW)).toEqual({
      ok: false,
      reason: "lost",
    });
    const old = ais({
      navigation: { position: leaf({ latitude: 40.6, longitude: 0.6 }, 900) },
    });
    expect(src(data({}, old)).read({ kind: "ais", id: SHIP }, NOW)).toEqual({
      ok: false,
      reason: "stale",
    });
  });
});

describe("TargetSource position", () => {
  it("returns a fixed position", () => {
    const r = new TargetSource(data(), SETTINGS).read(
      { kind: "position", lat: 41, lon: 1, name: "Mark" },
      NOW,
    );
    expect(r.ok && r.target).toMatchObject({
      kind: "position",
      position: { lat: 41, lon: 1 },
      label: "Mark",
    });
  });

  it("rejects invalid coordinates", () => {
    const r = new TargetSource(data(), SETTINGS).read(
      { kind: "position", lat: 95, lon: 1 },
      NOW,
    );
    expect(r).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("TargetSource fused", () => {
  const radar = (over: Record<string, unknown> = {}) => ({
    targets: {
      "radar:nav1-17": {
        navigation: {
          position: leaf({ latitude: 40.63, longitude: 0.61 }, 2),
          courseOverGroundTrue: leaf(0, 2),
          speedOverGround: leaf(0, 2),
        },
        ...over,
      },
    },
  });

  it("reads an unlinked radar target", () => {
    const r = new TargetSource(data(radar()), SETTINGS).read(
      { kind: "fused", id: "radar:nav1-17" },
      NOW,
    );
    expect(r.ok && r.target.position).toEqual({ lat: 40.63, lon: 0.61 });
    expect(r.ok && r.target.kind).toBe("fused");
  });

  it("takes length and name from the linked AIS vessel", () => {
    const d = data(radar({ sameAs: leaf(`vessels.${SHIP}`) }));
    const r = new TargetSource(d, SETTINGS).read(
      { kind: "fused", id: "radar:nav1-17" },
      NOW,
    );
    expect(r.ok && r.target.length).toBe(31);
    expect(r.ok && r.target.label).toBe("Sea Wolf");
    // The radar position is fresher than the AIS one and is used.
    expect(r.ok && r.target.position.lat).toBeCloseTo(40.63, 6);
  });

  it("falls back to the AIS position when the radar track is lost", () => {
    const lost = radar({ sameAs: leaf(`vessels.${SHIP}`) });
    (lost.targets["radar:nav1-17"] as Record<string, unknown>).navigation = {
      position: leaf(null, 1),
    };
    const r = new TargetSource(data(lost), SETTINGS).read(
      { kind: "fused", id: "radar:nav1-17" },
      NOW,
    );
    expect(r.ok && r.target.kind).toBe("fused");
    expect(r.ok && r.target.position.lat).toBeGreaterThan(40.62);
  });

  it("reports a lost or stale track without an AIS link", () => {
    const stale = radar();
    (stale.targets["radar:nav1-17"] as Record<string, unknown>).navigation = {
      position: leaf({ latitude: 40.6, longitude: 0.6 }, 60),
    };
    expect(
      new TargetSource(data(stale), SETTINGS).read(
        { kind: "fused", id: "radar:nav1-17" },
        NOW,
      ),
    ).toEqual({
      ok: false,
      reason: "stale",
    });
    const lost = radar();
    (lost.targets["radar:nav1-17"] as Record<string, unknown>).navigation = {
      position: leaf(null, 1),
    };
    expect(
      new TargetSource(data(lost), SETTINGS).read(
        { kind: "fused", id: "radar:nav1-17" },
        NOW,
      ),
    ).toEqual({
      ok: false,
      reason: "lost",
    });
    expect(
      new TargetSource(data(), SETTINGS).read(
        { kind: "fused", id: "radar:none" },
        NOW,
      ),
    ).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});

describe("listCandidates", () => {
  it("gives a speed only if it belongs to the position", () => {
    const position = leaf({ latitude: 40.65, longitude: 0.6 }, 1);
    const d = data({
      targets: {
        "radar:moving": {
          navigation: { position, speedOverGround: leaf(3.2, 1) },
        },
        "radar:old": {
          navigation: { position, speedOverGround: leaf(3.2, 600) },
        },
      },
    });
    const list = new TargetSource(d, SETTINGS).listCandidates(NOW);
    const of = (id: string) => list.find((c) => c.id === id)!;
    expect(of("radar:moving").speed).toBe(3.2);
    expect(of("radar:old")).not.toHaveProperty("speed");
  });

  it("lists vessels and targets by range and shows a fused pair once", () => {
    const d = data({
      targets: {
        "radar:linked": {
          navigation: {
            position: leaf({ latitude: 40.621, longitude: 0.6 }, 1),
          },
          sameAs: leaf(`vessels.${SHIP}`),
        },
        "radar:alone": {
          navigation: {
            position: leaf({ latitude: 40.65, longitude: 0.6 }, 1),
          },
        },
      },
    });
    const list = new TargetSource(d, SETTINGS).listCandidates(NOW);
    expect(list.map((c) => c.id)).toEqual([SHIP, "radar:alone"]);
    expect(list[0]).toMatchObject({
      kind: "ais",
      label: "Sea Wolf",
      fusedWith: "radar:linked",
    });
    expect(list[0]!.range).toBeLessThan(list[1]!.range);
    expect(list[1]).toMatchObject({ kind: "fused" });
  });

  it("leaves out stale vessels, null positions and own ship", () => {
    const old = ais({
      navigation: { position: leaf({ latitude: 40.6, longitude: 0.7 }, 5000) },
    });
    const nul = ais({ navigation: { position: leaf(null) } });
    const d = fakeData({
      vessels: {
        [SELF]: { navigation: { position: leaf(OWN) } },
        "urn:mrn:imo:mmsi:222": old,
        "urn:mrn:imo:mmsi:333": nul,
      },
    });
    expect(new TargetSource(d, SETTINGS).listCandidates(NOW)).toEqual([]);
  });

  it("leaves out what is beyond the list range", () => {
    const near = { ...SETTINGS, targetListRangeMetres: 1000 };
    expect(new TargetSource(data(), near).listCandidates(NOW)).toEqual([]);
    expect(new TargetSource(data(), SETTINGS).listCandidates(NOW)).toHaveLength(
      1,
    );
  });

  it("returns an empty list without an own position", () => {
    const d = fakeData({ vessels: { [SHIP]: ais() } });
    expect(new TargetSource(d, SETTINGS).listCandidates(NOW)).toEqual([]);
  });
});
