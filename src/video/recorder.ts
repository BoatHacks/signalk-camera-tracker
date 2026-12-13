import { spawn as spawnProcess } from "node:child_process";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "../signalk.js";

// Video of a collision alert (SPEC.md §3.15): one ffmpeg per camera copies the
// camera's stream into files of ten minutes each, from the camera's response to
// the alert until a little after it ends. Files are
// `<UTC date>/<UTC time>-<camera>-<number>.mp4`, with the account of the
// recording in `<UTC date>/<UTC time>-<camera>.json`.

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const BASE = /^\d{6}-[A-Za-z0-9_-]{1,40}$/;
const SEGMENT = /^(\d{6}-[A-Za-z0-9_-]{1,40})-(\d{3})\.mp4$/;
const RECORD = /^(\d{6}-[A-Za-z0-9_-]{1,40})\.json$/;

/** A camera that stays busy is checked against the quota this often. */
const QUOTA_CHECK_MS = 60_000;
/** Waiting for ffmpeg to finish a file before it is stopped by force. */
const STOP_GRACE_MS = 5000;

/** What a recording says about itself. */
export interface RecordingMeta {
  camera: { id: string; name: string; model?: string };
  level?: string;
  target?: string;
  cpa?: number;
  tcpa?: number;
  position?: { lat: number; lon: number };
}

export interface Video {
  /** `<date>/<time>-<camera>`; the files are `<id>-<number>.mp4`. */
  id: string;
  camera: string;
  start: string;
  end?: string;
  level?: string;
  target?: string;
  cpa?: number;
  tcpa?: number;
  running: boolean;
  bytes: number;
  files: string[];
}

/** The part of a child process that the recorder uses. */
export interface Child {
  stdin: { write(text: string): unknown } | null;
  stderr: {
    on(event: "data", handler: (chunk: Buffer) => void): unknown;
  } | null;
  kill(signal?: NodeJS.Signals): unknown;
  once(
    event: "exit" | "error",
    handler: (arg: number | null | Error) => void,
  ): unknown;
}

export interface RecorderOptions {
  dir: string;
  /** Most disk space for all videos, bytes. */
  maxBytes: number;
  now?: () => number;
  /** How long to go on after the alert ends. */
  tailMs?: number;
  /** Wait before starting again when ffmpeg ends during an alert. */
  retryMs?: number;
  segmentSeconds?: number;
  ffmpeg?: string;
  spawn?: (command: string, args: string[]) => Child;
  onProblem?: (cameraId: string, message: string) => void;
}

interface Running {
  base: string;
  date: string;
  camera: string;
  url: string;
  meta: RecordingMeta;
  startedAt: number;
  /** The number of the next file. */
  next: number;
  child?: Child;
  /** When the alert ended, so when to stop. */
  endedAt?: number;
  retryAt?: number;
  /** The folder is made and the account written; ffmpeg may start. */
  ready: boolean;
  checkedAt: number;
  /** Said once for each failure, not each second. */
  complained: boolean;
}

/** Take the login out of anything that is shown or logged. */
export const scrub = (text: string) => text.replace(/\/\/[^/@\s]*@/g, "//***@");

const defaultSpawn = (command: string, args: string[]): Child =>
  spawnProcess(command, args, { stdio: ["pipe", "ignore", "pipe"] });

export class VideoRecorder {
  private readonly running = new Map<string, Running>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;

  constructor(private readonly options: RecorderOptions) {
    this.now = options.now ?? Date.now;
  }

  /** One change on disk at a time. */
  private run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  isRecording(camera: string): boolean {
    return this.running.get(camera)?.child !== undefined;
  }

  /**
   * Called every second for a camera that records alerts. `url` is where its
   * stream is; `alerting` is whether it is responding to an alert.
   */
  step(
    camera: string,
    alerting: boolean,
    url: string | undefined,
    meta: () => RecordingMeta,
  ): void {
    const now = this.now();
    const run = this.running.get(camera);
    if (!run) {
      if (alerting && url !== undefined) this.begin(camera, url, meta(), now);
      return;
    }
    if (alerting) {
      delete run.endedAt;
      if (run.ready && run.child === undefined && now >= (run.retryAt ?? 0))
        this.launch(run);
      if (now - run.checkedAt >= QUOTA_CHECK_MS) {
        run.checkedAt = now;
        void this.prune();
      }
      return;
    }
    run.endedAt ??= now;
    if (now - run.endedAt >= (this.options.tailMs ?? 15_000))
      void this.finish(camera);
  }

  private begin(
    camera: string,
    url: string,
    meta: RecordingMeta,
    now: number,
  ): void {
    const iso = new Date(now).toISOString();
    const run: Running = {
      base: `${iso.slice(11, 19).replaceAll(":", "")}-${camera}`,
      date: iso.slice(0, 10),
      camera,
      url,
      meta,
      startedAt: now,
      next: 0,
      ready: false,
      checkedAt: now,
      complained: false,
    };
    if (!BASE.test(run.base)) return; // a camera name that cannot be a file name
    this.running.set(camera, run);
    void this.run(async () => {
      await mkdir(join(this.options.dir, run.date), { recursive: true });
      await this.write(run);
    })
      .then(() => this.prune())
      .then(() => {
        // Not if it was finished while the folder was being made.
        if (this.running.get(camera) !== run) return;
        run.ready = true;
        this.launch(run);
      })
      .catch((e: unknown) => this.fail(run, e));
  }

  private path(run: Running, name: string) {
    return join(this.options.dir, run.date, name);
  }

  private async write(run: Running, end?: number): Promise<void> {
    const record = {
      camera: run.meta.camera,
      start: new Date(run.startedAt).toISOString(),
      ...(end !== undefined && { end: new Date(end).toISOString() }),
      ...(run.meta.level !== undefined && { level: run.meta.level }),
      ...(run.meta.target !== undefined && { target: run.meta.target }),
      ...(run.meta.cpa !== undefined && { cpa: run.meta.cpa }),
      ...(run.meta.tcpa !== undefined && { tcpa: run.meta.tcpa }),
      ...(run.meta.position && { position: run.meta.position }),
    };
    await writeFile(
      this.path(run, `${run.base}.json`),
      JSON.stringify(record, null, 2),
    );
  }

  private launch(run: Running): void {
    const { options } = this;
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-rtsp_transport",
      "tcp",
      "-i",
      run.url,
      "-map",
      "0:v",
      "-map",
      "0:a?",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "32k",
      "-f",
      "segment",
      "-segment_time",
      String(options.segmentSeconds ?? 600),
      "-segment_start_number",
      String(run.next),
      "-segment_format",
      "mp4",
      // A file that is cut short, by a crash or a power loss, still plays.
      "-segment_format_options",
      "movflags=frag_keyframe+empty_moov",
      "-reset_timestamps",
      "1",
      this.path(run, `${run.base}-%03d.mp4`),
    ];
    let said = "";
    try {
      const child = (options.spawn ?? defaultSpawn)(
        options.ffmpeg ?? "ffmpeg",
        args,
      );
      run.child = child;
      delete run.retryAt;
      child.stderr?.on("data", (chunk) => {
        said = scrub(chunk.toString("utf8")).trim().split("\n").pop() ?? "";
      });
      child.once("error", (e) => {
        this.ended(run, child, e instanceof Error ? e.message : "failed");
      });
      child.once("exit", (code) => {
        this.ended(run, child, said || `ffmpeg stopped (${String(code)})`);
      });
    } catch (e) {
      this.fail(run, e);
    }
  }

  /** ffmpeg is gone: by itself, or because it was told to stop. */
  private ended(run: Running, child: Child, why: string): void {
    if (run.child !== child) return;
    delete run.child;
    if (this.running.get(run.camera) !== run) return; // finished already
    // A file may have been started; the next one is numbered after it.
    run.next += 1;
    run.retryAt = this.now() + (this.options.retryMs ?? 30_000);
    if (!run.complained) {
      run.complained = true;
      this.options.onProblem?.(run.camera, `video: ${why}`);
    }
  }

  private fail(run: Running, e: unknown): void {
    this.running.delete(run.camera);
    this.options.onProblem?.(
      run.camera,
      `video: ${scrub(e instanceof Error ? e.message : "failed")}`,
    );
  }

  /** Stop the camera's recording and close its account. */
  async finish(camera: string): Promise<void> {
    const run = this.running.get(camera);
    if (!run) return;
    this.running.delete(camera);
    const { child } = run;
    if (child) await this.stopChild(child);
    await this.run(async () => {
      await this.write(run, this.now()).catch(() => undefined);
      await this.pruneNow();
    }).catch(() => undefined);
  }

  private stopChild(child: Child): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
      }, STOP_GRACE_MS);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      child.once("exit", done);
      child.once("error", done);
      try {
        child.stdin?.write("q\n");
      } catch {
        child.kill("SIGINT");
      }
    });
  }

  /** Close every recording, when the plugin stops. */
  async stopAll(): Promise<void> {
    await Promise.all([...this.running.keys()].map((id) => this.finish(id)));
  }

  // --- what is on disk ---

  /** Every recording in the folder, oldest first. */
  private async scan(): Promise<Map<string, Video>> {
    const videos = new Map<string, Video>();
    let days: string[];
    try {
      days = (await readdir(this.options.dir)).filter((d) => DAY.test(d));
    } catch {
      return videos;
    }
    for (const date of days.sort()) {
      for (const name of (await readdir(join(this.options.dir, date))).sort()) {
        const record = RECORD.exec(name);
        const segment = SEGMENT.exec(name);
        const base = record?.[1] ?? segment?.[1];
        if (!base) continue;
        const id = `${date}/${base}`;
        let video = videos.get(id);
        if (!video) {
          video = {
            id,
            camera: base.slice(7),
            start: `${date}T${base.slice(0, 2)}:${base.slice(2, 4)}:${base.slice(4, 6)}.000Z`,
            running: [...this.running.values()].some(
              (r) => r.date === date && r.base === base,
            ),
            bytes: 0,
            files: [],
          };
          videos.set(id, video);
        }
        const size = (await stat(join(this.options.dir, date, name))).size;
        video.bytes += size;
        if (segment) video.files.push(`${date}/${name}`);
        else {
          try {
            const text = JSON.parse(
              await readFile(join(this.options.dir, date, name), "utf8"),
            ) as unknown;
            if (isRecord(text)) {
              if (typeof text.start === "string") video.start = text.start;
              if (typeof text.end === "string") video.end = text.end;
              if (typeof text.level === "string") video.level = text.level;
              if (typeof text.target === "string") video.target = text.target;
              if (typeof text.cpa === "number") video.cpa = text.cpa;
              if (typeof text.tcpa === "number") video.tcpa = text.tcpa;
            }
          } catch {
            // an unreadable account: the files are still listed
          }
        }
      }
    }
    return videos;
  }

  /** Newest first, `before` being the id of the last one already shown. */
  async list(before?: string, limit = 12): Promise<Video[]> {
    const all = [...(await this.run(() => this.scan())).values()]
      .filter((v) => v.files.length > 0)
      .sort((a, b) => (a.id < b.id ? 1 : -1));
    const from =
      before === undefined ? 0 : all.findIndex((v) => v.id === before) + 1;
    return all.slice(from, from + limit);
  }

  /** The path of a video file, for `<date>/<name>.mp4`. */
  async file(id: string): Promise<string | undefined> {
    const [date, name, ...rest] = id.split("/");
    if (rest.length || !DAY.test(date ?? "") || !SEGMENT.test(name ?? ""))
      return undefined;
    const path = join(this.options.dir, date!, name!);
    try {
      await stat(path);
      return path;
    } catch {
      return undefined;
    }
  }

  /** Delete a recording, `<date>/<time>-<camera>`; not one that is running. */
  async remove(id: string): Promise<boolean> {
    const [date, base, ...rest] = id.split("/");
    if (rest.length || !DAY.test(date ?? "") || !BASE.test(base ?? ""))
      return false;
    return this.run(async () => {
      const video = (await this.scan()).get(id);
      if (!video || video.running) return false;
      await this.delete(id, video);
      return true;
    });
  }

  private async delete(id: string, video: Video): Promise<void> {
    const [date] = id.split("/") as [string];
    for (const file of [...video.files, `${id}.json`]) {
      await rm(join(this.options.dir, file), { force: true });
    }
    const left = await readdir(join(this.options.dir, date)).catch(() => []);
    if (!left.length)
      await rm(join(this.options.dir, date), { recursive: true, force: true });
  }

  /** Delete the oldest recordings until the folder fits its quota. */
  prune(): Promise<void> {
    return this.run(() => this.pruneNow());
  }

  private async pruneNow(): Promise<void> {
    const videos = [...(await this.scan()).values()];
    let total = videos.reduce((n, v) => n + v.bytes, 0);
    for (const video of videos) {
      if (total <= this.options.maxBytes) break;
      if (video.running) continue;
      await this.delete(video.id, video);
      total -= video.bytes;
    }
  }

  /**
   * At start: close the account of a recording that a crash cut short, and
   * remove files with nothing in them.
   */
  reset(): Promise<void> {
    return this.run(async () => {
      for (const video of (await this.scan()).values()) {
        if (video.running) continue;
        const [date, base] = video.id.split("/") as [string, string];
        for (const file of video.files) {
          const path = join(this.options.dir, file);
          if ((await stat(path)).size === 0) await rm(path, { force: true });
        }
        if (video.end !== undefined) continue;
        const files = (
          await Promise.all(
            video.files.map(async (f) => ({
              f,
              at: (await stat(join(this.options.dir, f)).catch(() => undefined))
                ?.mtimeMs,
            })),
          )
        ).filter((x) => x.at !== undefined);
        const path = join(this.options.dir, date, `${base}.json`);
        if (!files.length) {
          await rm(path, { force: true });
          continue;
        }
        try {
          const record = JSON.parse(await readFile(path, "utf8")) as Record<
            string,
            unknown
          >;
          record.end = new Date(
            Math.max(...files.map((x) => x.at!)),
          ).toISOString();
          await writeFile(path, JSON.stringify(record, null, 2));
        } catch {
          // no account to close
        }
      }
    });
  }
}
