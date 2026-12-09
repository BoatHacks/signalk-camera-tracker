import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, OTHER, SHIP } from "../helpers/fake-manager.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "album-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const MINUTE = 60;
const HOUR = 3600;
/** About 5.8 knots. */
const UNDER_WAY = 3;

function setup(
  mast: Record<string, unknown> = { album: true },
  settings: Record<string, unknown> = {},
) {
  let now = NOW;
  const made = makeManager({
    mast,
    settings,
    now: () => now,
    pictureDir: dir,
  });
  made.own(UNDER_WAY, "day");
  const list = () => made.manager.pictures!.list();
  const reasons = async () => (await list()).map((p) => p.reason);
  const after = async (seconds: number) => {
    now += seconds * 1000;
    made.renew(now);
    await made.manager.poll();
    await made.manager.tick("mast");
    await made.manager.settled();
  };
  /** Let the camera arrive, as its own timer would. */
  const arrive = async () => {
    for (let i = 0; i < 3; i++) await made.manager.tick("mast");
  };
  const session = () => made.manager.session("mast")!;
  return { ...made, list, reasons, after, arrive, session };
}

describe("passage album: interval pictures", () => {
  it("takes one when it starts and then one every 15 minutes", async () => {
    const t = setup();
    await t.after(0);
    expect(await t.reasons()).toEqual(["passage interval"]);
    await t.after(14 * MINUTE);
    expect(await t.list()).toHaveLength(1);
    await t.after(MINUTE);
    expect(await t.list()).toHaveLength(2);
  });

  it("follows the interval setting", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 5 });
    await t.after(0);
    await t.after(5 * MINUTE);
    expect(await t.list()).toHaveLength(2);
  });

  it("takes none with an interval of 0", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 0 });
    await t.after(0);
    await t.after(HOUR);
    expect(await t.list()).toEqual([]);
  });

  it("is off unless switched on for the camera", async () => {
    const t = setup({});
    await t.after(0);
    await t.after(HOUR);
    expect(await t.list()).toEqual([]);
  });

  it("waits until the boat is under way", async () => {
    const t = setup();
    t.own(0.3);
    await t.after(0);
    await t.after(HOUR);
    expect(await t.list()).toEqual([]);
    t.own(UNDER_WAY);
    await t.after(1);
    expect(await t.list()).toHaveLength(1);
  });

  it("takes none at night, and goes on by day", async () => {
    const t = setup();
    t.own(UNDER_WAY, "night");
    await t.after(0);
    await t.after(HOUR);
    expect(await t.list()).toEqual([]);
    t.own(UNDER_WAY, "day");
    await t.after(1);
    expect(await t.list()).toHaveLength(1);
  });

  it("does not move the camera", async () => {
    const t = setup();
    await t.after(0);
    expect(t.session().state).toBe("idle");
    expect(t.drivers.get("mast")!.commands).not.toContain("preset:3");
  });
});

describe("passage album: vessels close by", () => {
  it("aims at one, takes its picture and goes home", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 0 });
    t.place(OTHER, 300);
    await t.after(0);
    expect(t.session().target?.id).toBe(OTHER);
    await t.arrive();
    await t.after(1);
    const [picture] = await t.list();
    expect(picture).toMatchObject({
      reason: "passage vessel",
      target: expect.any(String) as string,
    });
    expect(t.session().state).toBe("idle");
    expect(t.session().target).toBeUndefined();
  });

  it("leaves out the ones too far, at the range setting", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 0 });
    t.place(OTHER, 800);
    await t.after(0);
    expect(t.session().state).toBe("idle");
    const wide = setup(
      { album: true },
      { albumIntervalMinutes: 0, albumVesselMetres: 1000 },
    );
    wide.place(OTHER, 800);
    await wide.after(0);
    expect(wide.session().target?.id).toBe(OTHER);
    const off = setup(
      { album: true },
      { albumIntervalMinutes: 0, albumVesselMetres: 0 },
    );
    off.place(OTHER, 100);
    await off.after(0);
    expect(off.session().state).toBe("idle");
  });

  it("takes each vessel once in 12 hours", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 0 });
    t.place(OTHER, 300);
    await t.after(0);
    await t.arrive();
    await t.after(1);
    expect(await t.list()).toHaveLength(1);
    await t.after(11 * HOUR);
    expect(t.session().state).toBe("idle");
    expect(await t.list()).toHaveLength(1);
    await t.after(HOUR);
    expect(t.session().target?.id).toBe(OTHER);
    await t.arrive();
    await t.after(1);
    expect(await t.list()).toHaveLength(2);
  });

  it("takes the nearest first, then the next", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 0 });
    t.place(OTHER, 300);
    t.place(SHIP, 450);
    await t.after(0);
    expect(t.session().target?.id).toBe(OTHER);
    await t.arrive();
    await t.after(1);
    await t.after(1);
    expect(t.session().target?.id).toBe(SHIP);
  });

  it("gives up on a vessel the camera does not reach", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 0 });
    t.drivers.get("mast")!.ignoreMoves = true;
    t.place(OTHER, 300);
    await t.after(0);
    await t.after(40);
    expect(await t.list()).toEqual([]);
    expect(t.session().state).toBe("idle");
    await t.after(60);
    expect(t.session().state).toBe("idle");
  });

  it("takes none at night", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 0 });
    t.own(UNDER_WAY, "night");
    t.place(OTHER, 300);
    await t.after(0);
    expect(t.session().state).toBe("idle");
  });

  it("never interrupts a session of the user", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 0 });
    t.place(OTHER, 300);
    await t.manager.track("mast", { kind: "ais", id: SHIP });
    await t.after(1);
    await t.after(10);
    expect(t.session().target?.id).toBe(SHIP);
    expect(await t.list()).toEqual([]);
  });

  it("gives way when the user takes the camera in the middle of it", async () => {
    const t = setup({ album: true }, { albumIntervalMinutes: 0 });
    t.place(OTHER, 300);
    await t.after(0);
    await t.manager.track("mast", { kind: "ais", id: SHIP });
    await t.arrive();
    await t.after(2);
    expect(t.session().target?.id).toBe(SHIP);
    expect(await t.list()).toEqual([]);
  });

  it("never interrupts a collision alert", async () => {
    const t = setup(
      { album: true, trackAlerts: true },
      { albumIntervalMinutes: 0 },
    );
    t.place(OTHER, 300);
    t.raise(SHIP);
    await t.after(0);
    await t.arrive();
    await t.after(2);
    expect(t.session().target?.id).toBe(SHIP);
    expect(await t.reasons()).not.toContain("passage vessel");
  });

  it("takes the one a camera following the closest is looking at", async () => {
    const t = setup(
      { album: true, followClosest: true },
      { albumIntervalMinutes: 0 },
    );
    t.place(OTHER, 300);
    await t.after(0);
    await t.arrive();
    await t.after(1);
    expect(await t.reasons()).toEqual(["passage vessel"]);
    expect(t.session().target?.id).toBe(OTHER);
    expect(t.session().followClosest).toBe(true);
    await t.after(HOUR);
    expect(await t.list()).toHaveLength(1);
  });

  it("is off unless switched on for the camera", async () => {
    const t = setup({}, { albumIntervalMinutes: 0 });
    t.place(OTHER, 300);
    await t.after(0);
    expect(t.session().state).toBe("idle");
  });
});
