import { describe, expect, it } from "vitest";
import { NOW } from "../helpers/fake-data.js";
import {
  makeManager,
  memoryStore,
  OTHER,
  SHIP,
} from "../helpers/fake-manager.js";

function setup(over: Parameters<typeof makeManager>[0] = {}) {
  let now = NOW;
  const made = makeManager({
    mast: { followClosest: true },
    now: () => now,
    ...over,
  });
  const after = async (seconds: number) => {
    now += seconds * 1000;
    await made.manager.poll();
  };
  const session = () => made.manager.session("mast")!;
  /** The vessel the camera is aimed at, after a control step. */
  const target = async () => {
    made.renew(now);
    await made.manager.tick("mast");
    return session().target?.id;
  };
  return { ...made, after, session, target };
}

describe("follow the closest vessel", () => {
  it("tracks the nearest one, on opted-in cameras only", async () => {
    const t = setup();
    t.place(OTHER, 500);
    await t.after(0);
    expect(await t.target()).toBe(OTHER);
    expect(t.session().followClosest).toBe(true);
    expect(t.manager.session("stern")?.state).toBe("idle");
  });

  it("changes only for a clearly closer vessel, and not at once", async () => {
    const t = setup();
    await t.after(0);
    t.place(OTHER, 900);
    await t.after(20);
    expect(await t.target()).toBe(SHIP);
    t.place(OTHER, 500);
    await t.after(1);
    expect(await t.target()).toBe(OTHER);
    t.place(SHIP, 100);
    await t.after(5);
    expect(await t.target()).toBe(OTHER);
    await t.after(6);
    expect(await t.target()).toBe(SHIP);
  });

  it("moves on when the followed vessel disappears", async () => {
    const t = setup();
    t.place(OTHER, 500);
    await t.after(0);
    t.place(OTHER);
    await t.after(1);
    expect(await t.target()).toBe(SHIP);
  });

  it.each(["stop", "home", "jog", "track"] as const)(
    "pauses on the user's %s until switched on again",
    async (action) => {
      const t = setup();
      await t.after(0);
      if (action === "jog") await t.manager.jog("mast", { pan: 0, tilt: 0 });
      else if (action === "track")
        await t.manager.track("mast", { kind: "ais", id: OTHER });
      else await t.manager[action]("mast");
      await t.after(20);
      expect(t.session().followClosest).toBeUndefined();
      await t.manager.setFollowClosest("mast", true);
      expect(t.session()).toMatchObject({
        state: "acquiring",
        followClosest: true,
      });
    },
  );

  it("is switched in the webapp, saved, and stops the camera when off", async () => {
    const t = setup({ mast: {} });
    await t.after(0);
    expect(t.session().state).toBe("idle");
    await t.manager.setFollowClosest("mast", true);
    expect(t.session().state).toBe("acquiring");
    await t.manager.setFollowClosest("mast", false);
    expect(t.session().state).toBe("idle");
    expect(t.saved).toEqual([
      { id: "mast", on: true },
      { id: "mast", on: false },
    ]);
  });

  it("gives way to a collision alert and carries on afterwards", async () => {
    const t = setup({ mast: { followClosest: true, trackAlerts: true } });
    t.place(OTHER, 500);
    await t.after(0);
    t.raise(SHIP);
    await t.after(1);
    expect(await t.target()).toBe(SHIP);
    expect(t.session().collisionAlert).toBe(true);
    t.clear(SHIP);
    await t.after(1);
    await t.after(30);
    expect(await t.target()).toBe(OTHER);
    expect(t.session().collisionAlert).toBeUndefined();
    expect(t.drivers.get("mast")!.commands).not.toContain("preset:3");
  });

  it("leaves a resumed target alone", async () => {
    const store = memoryStore({
      mast: { target: { kind: "ais", id: OTHER } },
    });
    const t = setup({ resumeTracking: true, store });
    await t.manager.resume();
    await t.after(1);
    expect(t.session().followClosest).toBeUndefined();
  });
});
