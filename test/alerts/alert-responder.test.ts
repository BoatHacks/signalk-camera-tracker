import { afterEach, describe, expect, it, vi } from "vitest";
import { NOW } from "../helpers/fake-data.js";
import {
  makeManager,
  memoryStore,
  OTHER,
  SHIP,
} from "../helpers/fake-manager.js";

const MAST = { trackAlerts: true, siren: true };

function setup(over: Parameters<typeof makeManager>[0] = {}) {
  vi.useFakeTimers();
  let now = NOW;
  const made = makeManager({ mast: MAST, now: () => now, ...over });
  const commands = (id = "mast") => made.drivers.get(id)!.commands;
  const sirens = () => commands().filter((c) => c === "siren:on").length;
  /** Let time pass, then look at the alerts again. */
  const after = async (seconds: number) => {
    now += seconds * 1000;
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    await made.manager.pollAlerts();
  };
  const session = () => made.manager.session("mast")!;
  return { ...made, commands, sirens, after, session };
}

afterEach(() => vi.useRealTimers());

describe("collision alerts", () => {
  it("tracks the alerting vessel on opted-in cameras only", async () => {
    const t = setup();
    t.raise(SHIP);
    await t.after(0);
    expect(t.session()).toMatchObject({
      state: "acquiring",
      collisionAlert: true,
    });
    await t.manager.tick("mast");
    expect(t.session().target?.id).toBe(SHIP);
    expect(t.manager.session("stern")?.state).toBe("idle");
    expect(t.published.at(-1)?.collisionAlert).toBe(true);
  });

  it("ignores alerts below the configured level", async () => {
    const t = setup();
    t.raise(SHIP, "warn");
    await t.after(0);
    expect(t.session().state).toBe("idle");
    const warned = setup({ settings: { alertLevel: "warn" } });
    warned.raise(SHIP, "warn");
    await warned.after(0);
    expect(warned.session().state).toBe("acquiring");
  });

  it("sounds the siren once and switches it off after the set time", async () => {
    const t = setup({ settings: { sirenSeconds: 4 } });
    t.raise(SHIP);
    await t.after(0);
    expect(t.sirens()).toBe(1);
    await t.after(3);
    expect(t.commands()).not.toContain("siren:off");
    await t.after(1);
    expect(t.commands()).toContain("siren:off");
    await t.after(600);
    expect(t.sirens()).toBe(1);
  });

  it("stays silent without the setting, or on a camera without a siren", async () => {
    const quiet = setup({ mast: { trackAlerts: true } });
    quiet.raise(SHIP);
    await quiet.after(0);
    expect(quiet.sirens()).toBe(0);

    const onProblem = vi.fn();
    const none = setup({ sirenModel: false, onProblem });
    none.raise(SHIP);
    await none.after(0);
    await none.after(1);
    expect(none.sirens()).toBe(0);
    expect(none.session().collisionAlert).toBe(true);
    expect(onProblem).toHaveBeenCalledTimes(1);
  });

  it("silences an acknowledged alert and keeps tracking", async () => {
    const t = setup();
    t.raise(SHIP);
    await t.after(0);
    t.raise(SHIP, "alarm", { acknowledged: true });
    await t.after(1);
    expect(t.commands()).toContain("siren:off");
    expect(t.session().state).toBe("acquiring");
  });

  it("sounds again when the level rises, but not within 30 s", async () => {
    const t = setup({ settings: { alertLevel: "warn" } });
    t.raise(SHIP, "warn");
    await t.after(0);
    t.raise(SHIP, "alarm");
    await t.after(10);
    expect(t.sirens()).toBe(1);
    await t.after(21);
    expect(t.sirens()).toBe(2);
  });

  it("sounds again for a vessel returning after five minutes", async () => {
    const t = setup();
    t.raise(SHIP);
    await t.after(0);
    t.clear(SHIP);
    await t.after(60);
    t.raise(SHIP);
    await t.after(1);
    expect(t.sirens()).toBe(1);
    t.clear(SHIP);
    await t.after(60);
    await t.after(300);
    t.raise(SHIP);
    await t.after(1);
    expect(t.sirens()).toBe(2);
  });

  it("picks the most urgent alert and does not swap between equals", async () => {
    const t = setup({ settings: { alertLevel: "warn" } });
    t.raise(SHIP, "warn", { tcpa: 200 });
    t.raise(OTHER, "warn", { tcpa: 100 });
    await t.after(0);
    const followed = () =>
      t.published.filter((s) => s.cameraId === "mast").length;
    const before = followed();
    t.raise(SHIP, "warn", { tcpa: 50 });
    await t.after(1);
    expect(followed()).toBe(before);
    expect(t.manager.alertTarget("mast")).toBe(OTHER);
    t.raise(SHIP, "alarm", { tcpa: 500 });
    await t.after(1);
    expect(t.manager.alertTarget("mast")).toBe(SHIP);
  });

  it("returns to the earlier target 30 s after the alert clears", async () => {
    const store = memoryStore();
    const t = setup({ resumeTracking: true, store });
    await t.manager.track("mast", { kind: "ais", id: OTHER });
    t.raise(SHIP);
    await t.after(0);
    // The automatic target is not what a restart would resume.
    expect(JSON.stringify(store.load())).toContain(OTHER);
    expect(JSON.stringify(store.load())).not.toContain(SHIP);
    t.clear(SHIP);
    await t.after(1);
    expect(t.commands()).toContain("siren:off");
    await t.after(29);
    expect(t.session().collisionAlert).toBe(true);
    await t.after(1);
    expect(t.session()).toMatchObject({ state: "acquiring" });
    expect(t.session().collisionAlert).toBeUndefined();
    expect(t.commands()).not.toContain("preset:3");
  });

  it("goes home after the alert when nothing was being tracked", async () => {
    const t = setup();
    t.raise(SHIP);
    await t.after(0);
    t.clear(SHIP);
    await t.after(1);
    await t.after(30);
    expect(t.session().state).toBe("idle");
    expect(t.commands()).toContain("preset:3");
  });

  it.each(["stop", "home", "jog", "track"] as const)(
    "lets the user's %s win until the alert clears or rises",
    async (action) => {
      const t = setup({ settings: { alertLevel: "warn" } });
      t.raise(SHIP, "warn");
      await t.after(0);
      if (action === "jog") await t.manager.jog("mast", { pan: 1, tilt: 0 });
      else if (action === "track")
        await t.manager.track("mast", { kind: "ais", id: OTHER });
      else await t.manager[action]("mast");
      expect(t.commands()).toContain("siren:off");
      await t.after(2);
      expect(t.session().collisionAlert).toBeUndefined();
      t.raise(SHIP, "alarm");
      await t.after(1);
      expect(t.session().collisionAlert).toBe(true);
    },
  );

  it("takes over again once a dismissed alert has cleared", async () => {
    const t = setup();
    t.raise(SHIP);
    await t.after(0);
    await t.manager.stop("mast");
    t.clear(SHIP);
    await t.after(1);
    t.raise(SHIP);
    await t.after(1);
    expect(t.session().collisionAlert).toBe(true);
  });

  it("switches the siren off when the plugin starts and stops", async () => {
    const t = setup();
    await t.manager.startAlerts();
    expect(t.commands()).toEqual(["siren:off"]);
    t.raise(SHIP);
    await t.after(0);
    t.manager.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.commands().filter((c) => c === "siren:off")).toHaveLength(2);
  });
});
