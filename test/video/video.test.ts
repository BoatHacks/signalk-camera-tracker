import { EventEmitter } from "node:events";
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  scrub,
  VideoRecorder,
  type Child,
  type RecordingMeta,
} from "../../src/video/recorder.js";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, SHIP } from "../helpers/fake-manager.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "video-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const URL = "rtsp://admin:hunter2@10.0.0.9:554/video";
const META: RecordingMeta = { camera: { id: "mast", name: "Mast" } };

/** A stand-in for ffmpeg: notes its arguments, writes a file, stops on "q". */
class FakeChild extends EventEmitter implements Child {
  stdin = {
    write: (text: string) => {
      this.input.push(text);
      if (text.startsWith("q")) this.exit(0);
    },
  };
  stderr = new EventEmitter() as unknown as Child["stderr"];
  input: string[] = [];
  killed: string[] = [];
  constructor(readonly args: string[]) {
    super();
  }
  kill(signal?: NodeJS.Signals) {
    this.killed.push(signal ?? "SIGTERM");
    this.exit(null);
  }
  exit(code: number | null) {
    this.emit("exit", code);
  }
  say(text: string) {
    (this.stderr as unknown as EventEmitter).emit("data", Buffer.from(text));
  }
  /** The last argument is the file name pattern. */
  file(number: number, bytes: number) {
    const pattern = this.args[this.args.length - 1]!;
    return writeFile(
      pattern.replace("%03d", String(number).padStart(3, "0")),
      Buffer.alloc(bytes),
    );
  }
}

/**
 * Wait until the recorder is done on disk. It does one job at a time, so a
 * listing comes back only after the jobs before it. A job can lead to one
 * more: a recording starts with its account, then the quota, then ffmpeg.
 */
async function settle(r: VideoRecorder) {
  for (let i = 0; i < 3; i++) {
    await r.list();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function recorder(over: { maxBytes?: number } = {}) {
  let now = NOW;
  const children: FakeChild[] = [];
  const problems: string[] = [];
  const r = new VideoRecorder({
    dir,
    maxBytes: over.maxBytes ?? 1e9,
    now: () => now,
    tailMs: 15_000,
    retryMs: 30_000,
    spawn: (_cmd, args) => {
      const c = new FakeChild(args);
      children.push(c);
      return c;
    },
    onProblem: (_id, m) => problems.push(m),
  });
  const step = async (
    alerting: boolean,
    seconds = 1,
    url: string | null = URL,
  ) => {
    now += seconds * 1000;
    r.step("mast", alerting, url ?? undefined, () => META);
    await settle(r);
  };
  return { r, children, problems, step, now: () => now };
}

describe("recording an alert", () => {
  it("starts with the alert and copies the stream in files of ten minutes", async () => {
    const t = recorder();
    await t.step(true);
    expect(t.children).toHaveLength(1);
    const args = t.children[0]!.args;
    expect(args).toContain(URL);
    expect(args.join(" ")).toContain("-c:v copy");
    expect(args.join(" ")).toContain("-c:a aac");
    expect(args.join(" ")).toContain("-segment_time 600");
    expect(args.join(" ")).toContain("movflags=frag_keyframe+empty_moov");
    expect(t.r.isRecording("mast")).toBe(true);
    // Once only, however long the alert lasts.
    await t.step(true, 30);
    expect(t.children).toHaveLength(1);
  });

  it("goes on for 15 s after the alert, and takes it up again inside that time", async () => {
    const t = recorder();
    await t.step(true);
    await t.step(false, 10);
    expect(t.r.isRecording("mast")).toBe(true);
    await t.step(true, 2);
    await t.step(false, 10);
    expect(t.children).toHaveLength(1);
    expect(t.r.isRecording("mast")).toBe(true);
    await t.step(false, 16);
    expect(t.children[0]!.input).toEqual(["q\n"]);
    expect(t.r.isRecording("mast")).toBe(false);
  });

  it("writes an account of the recording, closed at its end", async () => {
    const t = recorder();
    await t.step(true);
    await t.children[0]!.file(0, 1000);
    const day = (await readdir(dir))[0]!;
    const names = await readdir(join(dir, day));
    expect(names).toHaveLength(2);
    expect(names.some((n) => /^\d{6}-mast\.json$/.test(n))).toBe(true);
    expect(names.some((n) => /^\d{6}-mast-000\.mp4$/.test(n))).toBe(true);
    await t.step(false, 1);
    await t.step(false, 20);
    const [video] = await t.r.list();
    expect(video).toMatchObject({
      camera: "mast",
      running: false,
    });
    expect(video!.end).toBeDefined();
    expect(video!.files).toHaveLength(1);
  });

  it("does nothing without a stream address", async () => {
    const t = recorder();
    await t.step(true, 1, null);
    expect(t.children).toEqual([]);
    expect(t.r.isRecording("mast")).toBe(false);
  });

  it("tries again after 30 s when ffmpeg stops, saying so once", async () => {
    const t = recorder();
    await t.step(true);
    t.children[0]!.say(`${URL}: Connection refused`);
    t.children[0]!.exit(1);
    await t.step(true, 5);
    expect(t.children).toHaveLength(1);
    expect(t.problems).toEqual([
      "video: rtsp://***@10.0.0.9:554/video: Connection refused",
    ]);
    await t.step(true, 30);
    expect(t.children).toHaveLength(2);
    // The next file is numbered after the first.
    expect(t.children[1]!.args).toContain("1");
    t.children[1]!.exit(1);
    await t.step(true, 31);
    expect(t.children).toHaveLength(3);
    expect(t.problems).toHaveLength(1);
  });

  it("stops ffmpeg by force when it does not obey", async () => {
    const t = recorder();
    await t.step(true);
    const child = t.children[0]!;
    child.stdin.write = () => undefined;
    const done = t.r.finish("mast");
    await new Promise((r) => setTimeout(r, 5200));
    await done;
    expect(child.killed).toEqual(["SIGKILL"]);
  }, 10_000);

  it("keeps the login out of messages", () => {
    expect(scrub("failed rtsp://admin:hunter2@10.0.0.9/x")).toBe(
      "failed rtsp://***@10.0.0.9/x",
    );
  });
});

describe("the quota", () => {
  async function recording(date: string, base: string, bytes: number) {
    await mkdir(join(dir, date), { recursive: true });
    await writeFile(join(dir, date, `${base}-000.mp4`), Buffer.alloc(bytes));
    await writeFile(
      join(dir, date, `${base}.json`),
      JSON.stringify({
        start: `${date}T${base.slice(0, 2)}:00:00.000Z`,
        end: `${date}T23:00:00.000Z`,
      }),
    );
  }

  it("deletes the oldest recordings first", async () => {
    await recording("2026-12-01", "100000-mast", 400);
    await recording("2026-12-02", "100000-mast", 400);
    await recording("2026-12-03", "100000-mast", 400);
    const t = recorder({ maxBytes: 1100 });
    await t.r.prune();
    expect((await t.r.list()).map((v) => v.id)).toEqual([
      "2026-12-03/100000-mast",
      "2026-12-02/100000-mast",
    ]);
    expect(await readdir(dir)).not.toContain("2026-12-01");
  });

  it("never deletes the recording that is running", async () => {
    const t = recorder({ maxBytes: 100 });
    await t.step(true);
    await t.children[0]!.file(0, 5000);
    await t.r.prune();
    const [video] = await t.r.list();
    expect(video).toMatchObject({ running: true });
    expect(video!.files).toHaveLength(1);
  });

  it("does not delete a running recording by request", async () => {
    const t = recorder();
    await t.step(true);
    await t.children[0]!.file(0, 10);
    const [video] = await t.r.list();
    expect(await t.r.remove(video!.id)).toBe(false);
    await t.step(false, 1);
    await t.step(false, 20);
    expect(await t.r.remove(video!.id)).toBe(true);
    expect(await t.r.list()).toEqual([]);
  });

  it("refuses names outside its folder", async () => {
    const t = recorder();
    expect(await t.r.file("../etc/passwd")).toBeUndefined();
    expect(await t.r.file("2026-12-01/../x.mp4")).toBeUndefined();
    expect(await t.r.remove("2026-12-01/../../x")).toBe(false);
  });
});

describe("after a crash", () => {
  it("closes the account of a recording that was cut short, and drops empty files", async () => {
    await mkdir(join(dir, "2026-12-05"));
    const file = join(dir, "2026-12-05", "101010-mast-000.mp4");
    await writeFile(file, Buffer.alloc(50));
    await utimes(
      file,
      new Date("2026-12-05T10:20:00Z"),
      new Date("2026-12-05T10:20:00Z"),
    );
    await writeFile(join(dir, "2026-12-05", "101010-mast-001.mp4"), "");
    await writeFile(
      join(dir, "2026-12-05", "101010-mast.json"),
      JSON.stringify({ start: "2026-12-05T10:10:10.000Z" }),
    );
    const t = recorder();
    await t.r.reset();
    const [video] = await t.r.list();
    expect(video!.end).toBe("2026-12-05T10:20:00.000Z");
    expect(video!.files).toEqual(["2026-12-05/101010-mast-000.mp4"]);
    expect((await stat(file)).size).toBe(50);
  });
});

describe("in the session manager", () => {
  function setup(mast: Record<string, unknown> = {}) {
    let now = NOW;
    const children: FakeChild[] = [];
    const made = makeManager({
      mast: { trackAlerts: true, alertVideo: true, ...mast },
      now: () => now,
      videoDir: dir,
      videoSpawn: (_c, args) => {
        const c = new FakeChild(args);
        children.push(c);
        return c;
      },
    });
    const after = async (seconds: number) => {
      now += seconds * 1000;
      made.renew(now);
      await made.manager.poll();
      await settle(made.manager.video!);
    };
    return { ...made, children, after };
  }

  it("records for the length of a collision alert", async () => {
    const t = setup();
    t.raise(SHIP, "alarm");
    await t.after(0);
    await t.after(1);
    expect(t.children).toHaveLength(1);
    expect(t.children[0]!.args).toContain(
      "rtsp://admin:hunter2@10.0.0.9:554/video",
    );
    expect(t.published.at(-1)?.recording).toBeUndefined();
    t.clear(SHIP);
    // The camera holds the target 30 s after the alert, then 15 s more.
    await t.after(1);
    await t.after(20);
    expect(t.children[0]!.input).toEqual([]);
    await t.after(11);
    await t.after(10);
    expect(t.children[0]!.input).toEqual([]);
    await t.after(6);
    expect(t.children[0]!.input).toEqual(["q\n"]);
  });

  it("says in the camera's state that it records", async () => {
    const t = setup();
    t.raise(SHIP, "alarm");
    await t.after(1);
    await t.after(1);
    expect(t.manager.session("mast")).toMatchObject({ recording: true });
    expect(t.manager.session("stern")).not.toHaveProperty("recording");
  });

  it("records the account of the alert", async () => {
    const t = setup();
    t.raise(SHIP, "alarm", { tcpa: 90 });
    await t.after(1);
    await t.after(1);
    await t.after(1);
    await t.children[0]!.file(0, 100);
    t.clear(SHIP);
    await t.after(1);
    await t.after(31);
    await t.after(16);
    const [video] = await t.manager.video!.list();
    expect(video).toMatchObject({ camera: "mast", level: "alarm", tcpa: 90 });
  });

  it("does not record unless switched on for the camera", async () => {
    const t = setup({ alertVideo: false });
    t.raise(SHIP, "alarm");
    await t.after(1);
    await t.after(5);
    expect(t.children).toEqual([]);
  });

  it("does not record without a stream address", async () => {
    const t = setup();
    t.drivers.get("mast")!.streamAddress = undefined;
    t.raise(SHIP, "alarm");
    await t.after(1);
    await t.after(5);
    expect(t.children).toEqual([]);
  });

  it("stops recording when the plugin stops", async () => {
    const t = setup();
    t.raise(SHIP, "alarm");
    await t.after(1);
    await t.after(1);
    t.manager.dispose();
    await settle(t.manager.video!);
    expect(t.children[0]!.input).toEqual(["q\n"]);
  });
});
