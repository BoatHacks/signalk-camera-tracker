import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commentFor } from "../../src/snapshots/details.js";
import { readComment } from "../../src/snapshots/exif.js";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, SHIP } from "../helpers/fake-manager.js";
import { parseExif } from "../helpers/jpeg.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "pictures-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function setup(mast: Record<string, unknown> = {}) {
  let now = NOW;
  const problems: string[] = [];
  const made = makeManager({
    mast,
    now: () => now,
    pictureDir: dir,
    onProblem: (_id, message) => problems.push(message),
  });
  const list = () => made.manager.pictures!.list();
  const after = async (seconds: number) => {
    now += seconds * 1000;
    made.renew(now);
    await made.manager.poll();
    await made.manager.settled();
  };
  return { ...made, problems, list, after };
}

const details = async (file: string) =>
  JSON.parse(readComment(await readFile(file))!) as Record<string, unknown>;

describe("taking a picture", () => {
  it("records own navigation and the target in the EXIF comment", async () => {
    const t = setup();
    await t.manager.track("mast", { kind: "ais", id: SHIP });
    await t.manager.tick("mast");
    const id = await t.manager.takePicture("mast");
    const file = (await t.manager.pictures!.file(id))!;
    const d = await details(file);
    expect(d).toMatchObject({
      reason: "button",
      camera: { id: "mast" },
      navigation: {
        position: { value: { latitude: 40.6, longitude: 0.6 } },
        headingTrue: { value: 0, source: "test.src" },
      },
      target: { kind: "ais", id: SHIP, name: "Sea Wolf" },
    });
    expect(d.range).toBeCloseTo(1000, -1);
    const { main, gps } = parseExif(await readFile(file));
    expect(main[0x010e]).toBe("Sea Wolf, MMSI 244060000");
    expect(gps[2]).toBeDefined();
    expect(gps[20]).toBeDefined();
    expect((await t.list())[0]).toMatchObject({
      id,
      reason: "button",
      target: "Sea Wolf",
      camera: "mast",
    });
  });

  it("records the lens, with the focal length at the current zoom", async () => {
    const t = setup();
    // The widest, halfway and the longest position.
    for (const [zoom, focal] of [
      [1, 2.7],
      [2.475, 8.1],
      [3.95, 13.5],
    ] as const) {
      t.drivers.get("mast")!.current.zoom = zoom;
      const id = await t.manager.takePicture("mast");
      const file = (await t.manager.pictures!.file(id))!;
      const { exif } = parseExif(await readFile(file));
      expect(exif[0x920a]).toBeCloseTo(focal, 3);
      expect(exif[0xa432]).toEqual([2.7, 13.5, 1.6, 3]);
      expect(exif[0xa433]).toBe("Fake");
      expect(exif[0xa434]).toBe("F1 built-in 2.7-13.5mm f/1.6-3");
      await t.after(1);
    }
  });

  it("works without a target", async () => {
    const t = setup();
    const id = await t.manager.takePicture("mast");
    const d = await details((await t.manager.pictures!.file(id))!);
    expect(d).not.toHaveProperty("target");
  });

  it("photographs a collision alert on arrival and 30 s later", async () => {
    const t = setup({ trackAlerts: true, pictureAlerts: true });
    t.raise(SHIP);
    await t.after(0);
    await t.manager.tick("mast");
    await t.after(1);
    await t.manager.tick("mast");
    await t.after(1);
    expect(await t.list()).toHaveLength(1);
    await t.after(30);
    await t.after(30);
    expect(await t.list()).toHaveLength(2);
    expect((await t.list())[0]!.reason).toBe("collision alert");
  });

  it("takes none for an alert unless switched on", async () => {
    const t = setup({ trackAlerts: true });
    t.raise(SHIP);
    await t.after(0);
    await t.manager.tick("mast");
    await t.after(40);
    expect(await t.list()).toEqual([]);
  });
});

describe("the comment", () => {
  const leaf = { value: 1, timestamp: "t".repeat(40), source: "s".repeat(40) };
  const big = (entries: number) => ({
    reason: "button",
    navigation: Object.fromEntries(
      Array.from({ length: entries }, (_, i) => [`path${i}`, leaf]),
    ),
  });

  it("drops times and sources, then the values, to fit", () => {
    const some = JSON.parse(commentFor(big(800))) as {
      shortened: string;
      navigation: Record<string, unknown>;
    };
    expect(some.shortened).toBe("times and sources left out");
    expect(some.navigation["path0"]).toEqual({ value: 1 });
    const huge = commentFor(big(6000));
    expect(huge.length).toBeLessThan(60_000);
    expect(JSON.parse(huge)).toEqual({
      reason: "button",
      shortened: "navigation left out",
    });
  });
});
