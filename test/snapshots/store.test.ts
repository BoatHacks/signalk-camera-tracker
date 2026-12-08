import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PictureStore } from "../../src/snapshots/store.js";

let root: string;
let now = Date.parse("2026-12-08T12:00:00Z");
let free = 1e12;

const make = (over: { maxBytes?: number; maxDays?: number } = {}) =>
  new PictureStore(join(root, "snapshots"), {
    maxBytes: over.maxBytes ?? 1e9,
    maxDays: over.maxDays ?? 90,
    now: () => now,
    freeBytes: () => Promise.resolve(free),
  });
const picture = (size = 100) => Buffer.alloc(size, 1);
const at = (iso: string) => new Date(iso);
const ids = async (store: PictureStore) =>
  (await store.list()).map((p) => p.id);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pictures-"));
  now = Date.parse("2026-12-08T12:00:00Z");
  free = 1e12;
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("picture store", () => {
  it("files pictures by day and time, newest first", async () => {
    const store = make();
    const first = await store.save(
      picture(),
      at("2026-12-07T09:00:00.5Z"),
      "mast",
    );
    const second = await store.save(
      picture(),
      at("2026-12-08T10:11:12Z"),
      "mast",
    );
    expect(first).toBe("2026-12-07/090000-500-mast.jpg");
    expect(await ids(store)).toEqual([second, first]);
    expect(await store.list({ before: second })).toMatchObject([
      { id: first, bytes: 100, keep: false },
    ]);
    expect(await store.list({ limit: 1 })).toHaveLength(1);
  });

  it("drops pictures past their age, except kept ones", async () => {
    const store = make({ maxDays: 30 });
    const old = await store.save(picture(), at("2026-12-08T09:00:00Z"), "a");
    const kept = await store.save(picture(), at("2026-12-08T09:00:01Z"), "a");
    await store.keep(kept, true);
    now += 31 * 86_400_000;
    await store.prune();
    expect(await ids(store)).toEqual([kept]);
    expect(await store.file(old)).toBeUndefined();
    // Empty day folders go too.
    await store.remove(kept);
    expect(await readdir(join(root, "snapshots"))).not.toContain("2026-12-08");
  });

  it("deletes the oldest to stay under the size limit", async () => {
    const store = make({ maxBytes: 250 });
    const first = await store.save(picture(), at("2026-12-08T09:00:00Z"), "a");
    await store.keep(first, true);
    await store.save(picture(), at("2026-12-08T09:00:01Z"), "a");
    const third = await store.save(picture(), at("2026-12-08T09:00:02Z"), "a");
    expect(await ids(store)).toEqual([third, first]);
  });

  it("remembers kept pictures across a restart", async () => {
    const id = await make().save(picture(), at("2026-12-08T09:00:00Z"), "a");
    await make().keep(id, true);
    expect((await make().list())[0]!.keep).toBe(true);
  });

  it("stops saving when the disk is nearly full", async () => {
    free = 400 * 1024 * 1024;
    await expect(
      make().save(picture(), at("2026-12-08T09:00:00Z"), "a"),
    ).rejects.toThrow("disk");
  });

  it("only ever touches its own pictures", async () => {
    const store = make();
    await writeFile(join(root, "secret.jpg"), "x");
    for (const id of [
      "../secret.jpg",
      "2026-12-08/../../secret.jpg",
      "/etc/passwd",
      "2026-12-08/x.jpg",
    ]) {
      expect(await store.file(id)).toBeUndefined();
      expect(await store.remove(id)).toBe(false);
      expect(await store.keep(id, true)).toBe(false);
    }
  });
});
