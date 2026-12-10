import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, SHIP } from "../helpers/fake-manager.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "panorama-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const MINUTE = 60;

function setup(
  mast: Record<string, unknown> = { panorama: true },
  settings: Record<string, unknown> = {},
  withPictures = true,
) {
  let now = NOW;
  const made = makeManager({
    mast,
    settings,
    now: () => now,
    ...(withPictures && { pictureDir: dir }),
  });
  made.anchor("state");
  made.own(0.1, "day", 0);
  const driver = made.drivers.get("mast")!;
  const moves: { pan: number; tilt: number }[] = [];
  const move = driver.moveAbsolute.bind(driver);
  driver.moveAbsolute = (target) => {
    moves.push({ pan: target.pan, tilt: target.tilt });
    return move(target);
  };
  const list = () => made.manager.pictures!.list();
  const reasons = async () =>
    (await list())
      .map((p) => p.reason)
      .sort()
      .filter(Boolean);
  const after = async (seconds: number) => {
    now += seconds * 1000;
    made.renew(now);
    await made.manager.poll();
    await made.manager.tick("mast");
    await made.manager.settled();
  };
  const session = () => made.manager.session("mast")!;
  return { ...made, driver, moves, list, reasons, after, session };
}

const ROUND = [
  "panorama 000",
  "panorama 060",
  "panorama 120",
  "panorama 180",
  "panorama 240",
  "panorama 300",
];

describe("panorama mode", () => {
  it("photographs the true bearings at anchor and goes home", async () => {
    const t = setup();
    await t.after(0);
    expect(await t.reasons()).toEqual(ROUND);
    expect(t.moves.map((m) => m.pan)).toEqual([0, 60, 120, 180, 240, 300]);
    expect(t.moves.every((m) => m.tilt === 0)).toBe(true);
    expect(t.driver.commands).toContain("preset:3");
    expect(t.session().state).toBe("idle");
    expect(t.session().panorama).toBeUndefined();
  });

  it("keeps to true bearings while the boat swings", async () => {
    const t = setup();
    t.own(undefined, undefined, 90);
    await t.after(0);
    [270, 330, 30, 90, 150, 210].forEach((pan, i) =>
      expect(t.moves[i]!.pan).toBeCloseTo(pan, 3),
    );
    expect(await t.reasons()).toEqual(ROUND);
  });

  it("follows the step setting", async () => {
    const t = setup({ panorama: true }, { panoramaStepDegrees: 90 });
    await t.after(0);
    expect(await t.reasons()).toEqual([
      "panorama 000",
      "panorama 090",
      "panorama 180",
      "panorama 270",
    ]);
  });

  it("skips what the camera cannot turn to", async () => {
    const t = setup();
    t.driver.capsValue.limits.panMax = 100;
    await t.after(0);
    expect(await t.reasons()).toEqual(["panorama 000", "panorama 060"]);
  });

  it("starts a round every interval, the first at once", async () => {
    const t = setup();
    await t.after(0);
    await t.after(59 * MINUTE);
    expect(await t.list()).toHaveLength(6);
    await t.after(MINUTE);
    expect(await t.list()).toHaveLength(12);
  });

  it("follows the interval setting", async () => {
    const t = setup({ panorama: true }, { panoramaIntervalMinutes: 10 });
    await t.after(0);
    await t.after(10 * MINUTE);
    expect(await t.list()).toHaveLength(12);
  });

  it("is off unless switched on for the camera", async () => {
    const t = setup({});
    await t.after(0);
    expect(await t.list()).toEqual([]);
  });

  it("runs only at anchor", async () => {
    const t = setup();
    t.anchor("off");
    await t.after(0);
    expect(await t.list()).toEqual([]);
    t.anchor("position");
    await t.after(1);
    expect(await t.list()).toHaveLength(6);
  });

  it("takes no pictures at night, unless set to use the camera's own night mode", async () => {
    const t = setup();
    t.own(undefined, "night");
    await t.after(0);
    await t.after(120 * MINUTE);
    expect(await t.list()).toEqual([]);
    t.own(undefined, "day");
    await t.after(1);
    expect(await t.list()).toHaveLength(6);
  });

  it("goes on at night when set to the camera's own night mode", async () => {
    const t = setup({ panorama: true, panoramaNight: "camera" });
    t.own(undefined, "night");
    await t.after(0);
    expect(await t.list()).toHaveLength(6);
  });

  it("leaves a camera alone that has a session of the user", async () => {
    const t = setup();
    await t.manager.track("mast", { kind: "ais", id: SHIP });
    await t.after(1);
    await t.after(60 * MINUTE);
    expect(await t.list()).toEqual([]);
  });

  it("leaves a camera alone that a collision alert or a man overboard holds", async () => {
    const alert = setup({ panorama: true, trackAlerts: true });
    alert.raise(SHIP);
    await alert.after(0);
    expect(await alert.reasons()).toEqual([]);
    const mob = setup({ panorama: true, trackMob: true });
    mob.raiseMob("mob-1", 500);
    await mob.after(0);
    expect(await mob.reasons()).toEqual([]);
  });

  it("stops when the user takes the camera in the middle of a round", async () => {
    const t = setup();
    const move = t.driver.moveAbsolute.bind(t.driver);
    let count = 0;
    t.driver.moveAbsolute = async (target) => {
      if (++count === 3) await t.manager.stop("mast");
      return move(target);
    };
    await t.after(0);
    expect((await t.list()).length).toBeLessThan(6);
    expect(count).toBeLessThan(6);
    expect(t.driver.commands).not.toContain("preset:3");
  });

  it("aims again when the boat swings while the camera turns", async () => {
    const t = setup();
    const move = t.driver.moveAbsolute.bind(t.driver);
    let first = true;
    t.driver.moveAbsolute = async (target) => {
      if (first) {
        first = false;
        t.own(undefined, undefined, 10);
      }
      return move(target);
    };
    await t.after(0);
    // North was aimed at heading 0, then again at heading 10.
    expect(t.moves[0]!.pan).toBeCloseTo(0, 3);
    expect(t.moves[1]!.pan).toBeCloseTo(350, 3);
    expect(await t.reasons()).toEqual(ROUND);
  });

  describe("one round on request", () => {
    it("runs at once, with the switch off, away from the anchor and at night", async () => {
      const t = setup({});
      t.anchor("off");
      t.own(0.1, "night", 0);
      t.manager.panoramaNow("mast");
      expect(t.session().panorama).toBe(true);
      await t.manager.settled();
      expect(await t.reasons()).toEqual(ROUND);
      expect(t.driver.commands).toContain("preset:3");
      expect(t.session().panorama).toBeUndefined();
    });

    it("waits one interval before the timer starts a round of its own", async () => {
      const t = setup();
      t.manager.panoramaNow("mast");
      await t.manager.settled();
      await t.after(30 * MINUTE);
      expect(await t.list()).toHaveLength(6);
      await t.after(30 * MINUTE);
      expect(await t.list()).toHaveLength(12);
    });

    it("refuses a camera that is busy, and a round already going", async () => {
      const t = setup({});
      await t.manager.track("mast", { kind: "ais", id: SHIP });
      expect(() => t.manager.panoramaNow("mast")).toThrow(/busy|free/);
      await t.manager.stop("mast");
      t.manager.panoramaNow("mast");
      expect(() => t.manager.panoramaNow("mast")).toThrow(/busy|free/);
      await t.manager.settled();
    });

    it("refuses when there is nowhere to keep pictures", async () => {
      const t = setup({}, {}, false);
      expect(() => t.manager.panoramaNow("mast")).toThrow(/pictures/);
    });

    it("ends when the user takes the camera", async () => {
      const t = setup({});
      t.manager.panoramaNow("mast");
      await t.manager.stop("mast");
      await t.manager.settled();
      expect((await t.list()).length).toBeLessThan(6);
    });
  });
});
