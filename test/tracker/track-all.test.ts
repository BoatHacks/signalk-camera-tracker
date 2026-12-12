import { describe, expect, it } from "vitest";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, SHIP } from "../helpers/fake-manager.js";

const ref = { kind: "ais" as const, id: SHIP };

function setup(mast: Record<string, unknown> = {}) {
  let now = NOW;
  const made = makeManager({ mast, now: () => now });
  made.place(SHIP, 800);
  // Heading east: the vessel is straight ahead, at pan = panZero.
  made.own(0.1, "day", 90);
  const after = async (seconds: number) => {
    now += seconds * 1000;
    made.renew(now);
    await made.manager.poll();
    await made.manager.tick("mast");
    await made.manager.tick("stern");
  };
  return { ...made, after };
}

describe("track with all cameras", () => {
  it("points every camera that can turn to it at the target", async () => {
    const t = setup();
    const out = await t.manager.trackAll(ref);
    expect(out.map((r) => [r.id, r.outcome])).toEqual([
      ["mast", "tracking"],
      ["stern", "tracking"],
    ]);
    for (const id of ["mast", "stern"]) {
      expect(t.manager.session(id).target?.id ?? ref.id).toBe(SHIP);
      expect(t.manager.session(id).state).not.toBe("idle");
    }
  });

  it("lets a camera wait that cannot turn to it, and carries on with the rest", async () => {
    // panZero 358 puts straight ahead in the pan dead zone.
    const t = setup({ mounting: { panZero: 358 } });
    const out = await t.manager.trackAll(ref);
    expect(out.map((r) => [r.id, r.outcome])).toEqual([
      ["mast", "waiting"],
      ["stern", "tracking"],
    ]);
    expect(out[0]!.message).toMatch(/turn|reach|range/i);
    expect(t.manager.session("mast").state).toBe("out-of-range");
    // The boat swings: the waiting camera picks the target up by itself.
    t.own(undefined, undefined, 180);
    await t.after(1);
    await t.after(1);
    expect(t.manager.session("mast").state).not.toBe("out-of-range");
  });

  it("says so when no camera can reach it, and the cameras wait", async () => {
    const t = setup({ mounting: { panZero: 358 } });
    t.drivers.get("stern")!.capsValue.limits.panMax = 0.5;
    t.drivers.get("stern")!.capsValue.limits.panMin = 0;
    t.own(undefined, undefined, 90);
    const out = await t.manager.trackAll(ref);
    expect(out.filter((r) => r.outcome === "tracking")).toEqual([]);
    expect(out.every((r) => r.outcome === "waiting")).toBe(true);
  });

  it("takes the cameras from what they were doing, like a single track", async () => {
    const t = setup();
    await t.manager.track("stern", { kind: "position", lat: 40.7, lon: 0.7 });
    await t.manager.trackAll(ref);
    expect(t.manager.session("stern").target?.id ?? ref.id).toBe(SHIP);
  });
});
