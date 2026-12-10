import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FragmentLibrary } from "../../src/audio/speech.js";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, OTHER, SHIP } from "../helpers/fake-manager.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mob-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function setup(
  mast: Record<string, unknown> = { trackMob: true },
  over: Parameters<typeof makeManager>[0] = {},
) {
  let now = NOW;
  const requested: string[] = [];
  const fragments: FragmentLibrary = {
    audio: (id) => {
      requested.push(id);
      return Promise.resolve(Buffer.alloc(100));
    },
  };
  const made = makeManager({
    mast,
    now: () => now,
    fragments,
    pictureDir: dir,
    ...over,
  });
  const driver = () => made.drivers.get("mast")!;
  const session = () => made.manager.session("mast")!;
  const step = async (seconds = 1) => {
    now += seconds * 1000;
    made.renew(now);
    await made.manager.poll();
    await made.manager.tick("mast");
    await made.manager.settled();
    await new Promise((r) => setTimeout(r, 5));
  };
  return { ...made, driver, session, step, requested };
}

describe("man overboard", () => {
  it("aims opted-in cameras at the position, and holds it", async () => {
    const t = setup();
    t.raiseMob("mob-1", 500);
    await t.step();
    expect(t.session()).toMatchObject({ mob: true });
    expect(t.session().target?.kind).toBe("position");
    expect(t.session().target?.label).toMatch(/overboard/i);
    expect(t.session().aim?.info.range).toBeCloseTo(500, -1);
    expect(t.manager.session("stern")?.state).toBe("idle");
    await t.step(10);
    expect(t.session().mob).toBe(true);
  });

  it("leaves cameras alone that have not opted in", async () => {
    const t = setup({});
    t.raiseMob("mob-1", 500);
    await t.step();
    expect(t.session().state).toBe("idle");
    expect(t.session().mob).toBeUndefined();
  });

  it("uses the own position at that moment when the alarm has none", async () => {
    const t = setup();
    t.raiseMob("mob-1");
    await t.step();
    expect(t.session().mob).toBe(true);
    expect(t.session().target?.kind).toBe("position");
    // Own position: inside the camera's dead zone around the mast, but a target.
    expect(t.session().target?.position).toMatchObject({ lat: 40.6, lon: 0.6 });
  });

  it("goes to the newest of several alarms", async () => {
    const t = setup();
    t.raiseMob("first", 500);
    await t.step();
    t.raiseMob("second", 900);
    await t.step(5);
    expect(t.session().aim?.info.range).toBeCloseTo(900, -1);
  });

  it("takes the camera from a collision alert, which resumes afterwards", async () => {
    const t = setup({ trackMob: true, trackAlerts: true });
    t.raise(SHIP);
    await t.step();
    expect(t.session().target?.id).toBe(SHIP);
    t.raiseMob("mob-1", 500);
    await t.step();
    expect(t.session().mob).toBe(true);
    expect(t.session().target?.kind).toBe("position");
    await t.step(30);
    expect(t.session().target?.kind).toBe("position");
    t.clearMob();
    await t.step();
    await t.step(2);
    expect(t.session().mob).toBeUndefined();
    expect(t.session().target?.id).toBe(SHIP);
  });

  it("is not interrupted by the lookout round, following the closest, or the album", async () => {
    const t = setup(
      { trackMob: true, lookout: true, album: true },
      { settings: { albumIntervalMinutes: 0 } },
    );
    t.place(OTHER, 300);
    t.own(3, "day");
    t.raiseMob("mob-1", 500);
    for (let i = 0; i < 40; i++) await t.step(1);
    expect(t.session().mob).toBe(true);
    expect(t.session().target?.kind).toBe("position");
  });

  it.each(["stop", "home", "jog", "track"] as const)(
    "gives way to the user's %s, with a way back",
    async (action) => {
      const t = setup();
      t.raiseMob("mob-1", 500);
      await t.step();
      if (action === "jog") await t.manager.jog("mast", { pan: 0, tilt: 0 });
      else if (action === "track") {
        await t.manager.track("mast", { kind: "ais", id: SHIP });
      } else await t.manager[action]("mast");
      await t.step(5);
      expect(t.session().mob).toBeUndefined();
      expect(t.session().mobPaused).toBe(true);
      await t.manager.resumeMob("mast");
      await t.step();
      expect(t.session().mob).toBe(true);
      expect(t.session().mobPaused).toBeUndefined();
      expect(t.session().target?.kind).toBe("position");
    },
  );

  it("cannot be resumed when there is no alarm", async () => {
    const t = setup();
    await expect(t.manager.resumeMob("mast")).rejects.toThrow(/overboard/);
  });

  it("returns to the user's target when cleared", async () => {
    const t = setup();
    await t.manager.track("mast", { kind: "ais", id: SHIP });
    await t.step();
    t.raiseMob("mob-1", 500);
    await t.step();
    expect(t.session().mob).toBe(true);
    t.clearMob();
    await t.step();
    await t.step(2);
    expect(t.session().mob).toBeUndefined();
    expect(t.session().target?.id).toBe(SHIP);
  });

  it("goes home when cleared with nothing before it", async () => {
    const t = setup();
    t.raiseMob("mob-1", 500);
    await t.step();
    t.clearMob();
    await t.step();
    expect(t.driver().commands).toContain("preset:3");
    expect(t.session().state).toBe("idle");
    expect(t.session().mobPaused).toBeUndefined();
  });

  it("is said aloud once, in the quiet hours too", async () => {
    const hour = new Date(NOW).getHours();
    const t = setup(
      { trackMob: true, spokenWarnings: true },
      {
        settings: {
          speechQuietFromHour: hour,
          speechQuietToHour: (hour + 2) % 24,
        },
      },
    );
    t.raiseMob("mob-1", 500);
    await t.step();
    expect(t.requested).toEqual([
      "man-overboard",
      "starboard-beam",
      "five",
      "hundred",
      "metres",
    ]);
    await t.step(30);
    expect(t.driver().spoken).toHaveLength(1);
  });

  it("is photographed on arrival and 30 s later", async () => {
    const t = setup({ trackMob: true, pictureAlerts: true });
    t.raiseMob("mob-1", 500);
    for (let i = 0; i < 4; i++) await t.step(1);
    expect(await t.manager.pictures!.list()).toHaveLength(1);
    await t.step(35);
    const pictures = await t.manager.pictures!.list();
    expect(pictures.length).toBeGreaterThanOrEqual(2);
    expect(pictures[0]!.reason).toBe("man overboard");
  });
});

describe("the light", () => {
  it("is switched on and off by the user during the alarm", async () => {
    const t = setup();
    t.raiseMob("mob-1", 500);
    await t.step();
    expect(t.session().lightable).toBe(true);
    await t.manager.setLight("mast", true);
    expect(t.driver().commands).toContain("light:on");
    expect(t.session().lit).toBe(true);
    await t.manager.setLight("mast", false);
    expect(t.driver().commands.at(-1)).toBe("light:off");
    expect(t.session().lit).toBeUndefined();
  });

  it("is never switched on by itself", async () => {
    const t = setup();
    t.raiseMob("mob-1", 500);
    for (let i = 0; i < 5; i++) await t.step(1);
    expect(t.driver().commands).not.toContain("light:on");
  });

  it("is refused without an alarm, and where the camera has none", async () => {
    const t = setup();
    await expect(t.manager.setLight("mast", true)).rejects.toThrow(/overboard/);
    const bare = setup({ trackMob: true }, { lightModel: false });
    bare.raiseMob("mob-1", 500);
    await bare.step();
    expect(bare.session().lightable).toBeUndefined();
    await expect(bare.manager.setLight("mast", true)).rejects.toThrow(/light/);
  });

  it.each(["clear", "stop", "track"] as const)(
    "goes off on %s",
    async (how) => {
      const t = setup();
      t.raiseMob("mob-1", 500);
      await t.step();
      await t.manager.setLight("mast", true);
      if (how === "clear") {
        t.clearMob();
        await t.step();
      } else if (how === "stop") await t.manager.stop("mast");
      else await t.manager.track("mast", { kind: "ais", id: SHIP });
      const commands = t.driver().commands;
      expect(commands.lastIndexOf("light:off")).toBeGreaterThan(
        commands.lastIndexOf("light:on"),
      );
      expect(t.session().lit).toBeUndefined();
    },
  );
});
