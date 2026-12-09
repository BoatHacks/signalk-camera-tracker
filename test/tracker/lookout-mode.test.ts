import { describe, expect, it } from "vitest";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, OTHER, SHIP } from "../helpers/fake-manager.js";

const THIRD = "urn:mrn:imo:mmsi:333333333";

function setup(over: Parameters<typeof makeManager>[0] = {}) {
  let now = NOW;
  const made = makeManager({
    mast: { lookout: true },
    now: () => now,
    ...over,
  });
  /** A second passes: data is fresh, the mode and the camera take a step. */
  const step = async (seconds = 1) => {
    now += seconds * 1000;
    made.renew(now);
    await made.manager.poll();
    await made.manager.tick("mast");
  };
  const session = () => made.manager.session("mast")!;
  return { ...made, step, session, target: () => session().target?.id };
}

describe("lookout round", () => {
  it("visits the vessels nearest first, ten seconds each from arrival", async () => {
    const t = setup();
    t.place(OTHER, 500);
    await t.step(0);
    expect(t.target()).toBe(OTHER);
    expect(t.session().lookout).toBe(true);
    await t.step(1); // the camera arrives
    await t.step(1); // the round notices
    await t.step(9);
    expect(t.target()).toBe(OTHER);
    await t.step(1);
    expect(t.target()).toBe(SHIP);
  });

  it("starts a new round after the last vessel, and visits each once per round", async () => {
    const t = setup();
    t.place(OTHER, 500);
    const seen: (string | undefined)[] = [];
    for (let i = 0; i < 45; i++) {
      await t.step(1);
      if (seen.at(-1) !== t.target()) seen.push(t.target());
    }
    expect(seen.slice(0, 3)).toEqual([OTHER, SHIP, OTHER]);
  });

  it("keeps to the range limit and the number of vessels", async () => {
    const t = setup({ settings: { lookoutMaxVessels: 2 } });
    t.place(OTHER, 500);
    t.place(THIRD, 700);
    const seen = new Set<string | undefined>();
    for (let i = 0; i < 60; i++) {
      await t.step(1);
      seen.add(t.target());
    }
    expect([...seen].sort()).toEqual([OTHER, THIRD].sort());
    const far = setup();
    far.place(OTHER, 6000);
    for (let i = 0; i < 40; i++) {
      await far.step(1);
      expect(far.target()).toBe(SHIP);
    }
  });

  it("skips a vessel the camera cannot turn to", async () => {
    const t = setup();
    t.drivers.get("mast")!.capsValue.limits.panMax = 100;
    t.place(OTHER, -500); // west
    for (let i = 0; i < 40; i++) {
      await t.step(1);
      expect(t.target()).toBe(SHIP);
    }
  });

  it("moves on at once when a vessel is lost", async () => {
    const t = setup();
    t.place(OTHER, 500);
    await t.step(0);
    await t.step(1);
    t.place(OTHER);
    await t.step(1);
    await t.step(1);
    expect(t.target()).toBe(SHIP);
  });

  it("goes home when there is nobody, and starts when someone appears", async () => {
    const t = setup();
    t.place(SHIP);
    await t.step(1);
    await t.step(1);
    expect(t.session().state).toBe("idle");
    expect(t.drivers.get("mast")!.commands).toContain("preset:3");
    t.place(OTHER, 500);
    await t.step(1);
    await t.step(1);
    expect(t.target()).toBe(OTHER);
  });

  it("goes to the next vessel when asked", async () => {
    const t = setup();
    t.place(OTHER, 500);
    await t.step(0);
    expect(t.target()).toBe(OTHER);
    await t.manager.lookoutNext("mast");
    await t.manager.tick("mast");
    expect(t.target()).toBe(SHIP);
  });

  it.each(["stop", "home", "jog", "track"] as const)(
    "pauses on the user's %s until switched on again",
    async (action) => {
      const t = setup();
      t.place(OTHER, 500);
      await t.step(0);
      if (action === "jog") await t.manager.jog("mast", { pan: 0, tilt: 0 });
      else if (action === "track")
        await t.manager.track("mast", { kind: "ais", id: SHIP });
      else await t.manager[action]("mast");
      await t.step(1);
      const held = t.target();
      for (let i = 0; i < 30; i++) await t.step(1);
      expect(t.target()).toBe(held);
      expect(t.session().lookout).toBeUndefined();
      await t.manager.setLookout("mast", true);
      expect(t.session().lookout).toBe(true);
      expect(t.session().state).toBe("acquiring");
    },
  );

  it("gives way to a collision alert and carries on afterwards", async () => {
    const t = setup({ mast: { lookout: true, trackAlerts: true } });
    t.place(OTHER, 500);
    await t.step(0);
    t.raise(SHIP);
    await t.step(1);
    expect(t.target()).toBe(SHIP);
    expect(t.session().collisionAlert).toBe(true);
    for (let i = 0; i < 20; i++) await t.step(1);
    expect(t.target()).toBe(SHIP);
    t.clear(SHIP);
    for (let i = 0; i < 60; i++) await t.step(1);
    expect(t.session().collisionAlert).toBeUndefined();
    expect(t.session().lookout).toBe(true);
    expect(t.drivers.get("mast")!.commands).not.toContain("preset:3");
  });

  it("visits a vessel with an alert first", async () => {
    const t = setup({ mast: { lookout: true } });
    t.place(OTHER, 500);
    t.raise(SHIP);
    await t.step(0);
    expect(t.target()).toBe(SHIP);
  });

  it("is exclusive with following the closest vessel, and saved", async () => {
    const t = setup({ mast: { followClosest: true } });
    await t.manager.setLookout("mast", true);
    expect(t.session()).toMatchObject({ lookout: true });
    expect(t.session().followClosest).toBeUndefined();
    await t.manager.setFollowClosest("mast", true);
    expect(t.session().lookout).toBeUndefined();
    expect(t.session().followClosest).toBe(true);
    await t.manager.setLookout("mast", false);
    await t.manager.setLookout("mast", true);
    expect(t.lookoutSaved).toEqual([
      { id: "mast", on: true },
      { id: "mast", on: false },
      { id: "mast", on: false },
      { id: "mast", on: true },
    ]);
    expect(t.saved.at(-1)).toEqual({ id: "mast", on: false });
  });

  it("stops the camera when switched off", async () => {
    const t = setup({ mast: {} });
    await t.manager.setLookout("mast", true);
    expect(t.session().state).toBe("acquiring");
    await t.manager.setLookout("mast", false);
    expect(t.session().state).toBe("idle");
  });
});
