import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rmdir,
  stat,
  statfs,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

// Pictures on disk, one JPEG each: `<UTC date>/<UTC time>-<camera>.jpg`, so
// names sort by time. Which ones to keep is noted in `keep.json`.

/** Nothing more is saved below this much free space. */
const MIN_FREE_BYTES = 500 * 1024 * 1024;
const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NAME = /^\d{6}-\d{3}-[A-Za-z0-9_-]{1,40}\.jpg$/;

export interface StoreOptions {
  maxBytes: number;
  maxDays: number;
  now?: () => number;
  freeBytes?: () => Promise<number>;
}

export interface StoredPicture {
  id: string;
  bytes: number;
  keep: boolean;
}

const valid = (id: string) => {
  const [date, name, ...rest] = id.split("/");
  return !rest.length && DATE.test(date ?? "") && NAME.test(name ?? "");
};

const takenAt = (id: string) =>
  Date.parse(
    `${id.slice(0, 10)}T${id.slice(11, 13)}:${id.slice(13, 15)}:${id.slice(15, 17)}Z`,
  );

export class PictureStore {
  private sizes: Map<string, number> | undefined;
  private kept = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly root: string,
    private readonly options: StoreOptions,
  ) {}

  /** One change at a time. */
  private run<T>(job: (sizes: Map<string, number>) => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => job(await this.index()));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async index(): Promise<Map<string, number>> {
    if (this.sizes) return this.sizes;
    await mkdir(this.root, { recursive: true });
    const sizes = new Map<string, number>();
    for (const date of await readdir(this.root)) {
      if (!DATE.test(date)) continue;
      for (const name of await readdir(join(this.root, date))) {
        const id = `${date}/${name}`;
        if (valid(id))
          sizes.set(id, (await stat(join(this.root, date, name))).size);
      }
    }
    try {
      const saved = JSON.parse(
        await readFile(join(this.root, "keep.json"), "utf8"),
      ) as unknown;
      if (Array.isArray(saved))
        this.kept = new Set(saved.filter((id) => typeof id === "string"));
    } catch {
      this.kept = new Set();
    }
    return (this.sizes = sizes);
  }

  private async saveKept(): Promise<void> {
    const file = join(this.root, "keep.json");
    await writeFile(`${file}.new`, JSON.stringify([...this.kept]));
    await rename(`${file}.new`, file);
  }

  private async drop(sizes: Map<string, number>, id: string): Promise<void> {
    const file = join(this.root, id);
    await unlink(file).catch(() => undefined);
    sizes.delete(id);
    // Fails, harmlessly, while the day has other pictures.
    await rmdir(dirname(file)).catch(() => undefined);
    if (this.kept.delete(id)) await this.saveKept();
  }

  private async freeBytes(): Promise<number> {
    if (this.options.freeBytes) return this.options.freeBytes();
    const fs = await statfs(this.root);
    return fs.bavail * fs.bsize;
  }

  save(jpeg: Buffer, at: Date, camera: string): Promise<string> {
    return this.run(async (sizes) => {
      if ((await this.freeBytes()) < MIN_FREE_BYTES)
        throw new Error("the disk is nearly full, picture not saved");
      let time = at.getTime();
      let id: string;
      do {
        const iso = new Date(time++).toISOString();
        id = `${iso.slice(0, 10)}/${iso.slice(11, 19).replaceAll(":", "")}-${iso.slice(20, 23)}-${camera}.jpg`;
      } while (sizes.has(id));
      await mkdir(dirname(join(this.root, id)), { recursive: true });
      await writeFile(join(this.root, id), jpeg);
      sizes.set(id, jpeg.length);
      await this.trim(sizes);
      return id;
    });
  }

  private async trim(sizes: Map<string, number>): Promise<void> {
    const oldest = [...sizes.keys()].sort().filter((id) => !this.kept.has(id));
    const limit =
      (this.options.now ?? Date.now)() - this.options.maxDays * DAY_MS;
    let total = [...sizes.values()].reduce((a, b) => a + b, 0);
    for (const id of oldest) {
      if (takenAt(id) >= limit && total <= this.options.maxBytes) break;
      total -= sizes.get(id)!;
      await this.drop(sizes, id);
    }
  }

  prune(): Promise<void> {
    return this.run((sizes) => this.trim(sizes));
  }

  /** Newest first, optionally only those before a given picture. */
  list(
    page: { before?: string | undefined; limit?: number } = {},
  ): Promise<StoredPicture[]> {
    return this.run((sizes) =>
      Promise.resolve(
        [...sizes.keys()]
          .filter((id) => !page.before || id < page.before)
          .sort()
          .reverse()
          .slice(0, page.limit)
          .map((id) => ({
            id,
            bytes: sizes.get(id)!,
            keep: this.kept.has(id),
          })),
      ),
    );
  }

  /** The path of a stored picture. */
  file(id: string): Promise<string | undefined> {
    return this.run((sizes) =>
      Promise.resolve(sizes.has(id) ? join(this.root, id) : undefined),
    );
  }

  /** The start of a picture, where the EXIF is. */
  async head(id: string): Promise<Buffer | undefined> {
    const file = await this.file(id);
    if (!file) return undefined;
    const handle = await open(file);
    try {
      const buffer = Buffer.alloc(70_000);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  keep(id: string, keep: boolean): Promise<boolean> {
    return this.run(async (sizes) => {
      if (!sizes.has(id)) return false;
      if (keep) this.kept.add(id);
      else this.kept.delete(id);
      await this.saveKept();
      return true;
    });
  }

  remove(id: string): Promise<boolean> {
    return this.run(async (sizes) => {
      if (!sizes.has(id)) return false;
      await this.drop(sizes, id);
      return true;
    });
  }
}
