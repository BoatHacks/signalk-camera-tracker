import { createHash } from "node:crypto";
import {
  CameraError,
  type CameraCaps,
  type CameraInfo,
  type Caption,
  type CaptionMemo,
  type Lens,
  type CameraDriver,
  type CameraPose,
} from "./driver.js";
import { playTalk } from "../audio/talk.js";
import { DigestClient } from "./digest-auth.js";
import type { CameraConfig, CameraLimits } from "../types.js";

// Dahua native HTTP API (`/cgi-bin/ptz.cgi`). Gives true position feedback and
// reads its limits from the camera. Measured on a DH-SD3C405DB (2026-12-07):
// motion commands block until the move is done and queue behind each other in
// the camera, while status queries are answered at any time.

/** Longest slew per command, so that a stop takes effect within about 2 s. */
const MAX_STEP_DEGREES = 30;

/**
 * PositionABS zoom argument (1..128) against the resulting optical
 * magnification. The argument saturates at 128 = 3.95x even though the camera
 * lists 5x; the response is mildly non-linear, so a measured table is used.
 */
const ZOOM_TABLE: readonly (readonly [arg: number, zoom: number])[] = [
  [1, 1.0],
  [10, 1.15],
  [20, 1.37],
  [32, 1.67],
  [48, 2.03],
  [64, 2.4],
  [80, 2.77],
  [96, 3.14],
  [112, 3.51],
  [128, 3.95],
];
/** The camera answers a restart only when its self-check is over. */
const RESTART_TIMEOUT_MS = 120_000;

// The picture caption uses the camera's second custom title. The font size is
// one setting for everything on the picture, the date and time included.
const WIDGET = "VideoWidget[0]";
const TITLE = `${WIDGET}.CustomTitle[1]`;
/** Small but still readable on the full picture. */
const SMALL_FONT = 32;
/** Top left, on the camera's 0..8191 grid. */
const CAPTION_RECT = [150, 300, 7000, 1600];
const CAPTION_KEYS = [
  `${WIDGET}.FontSize`,
  `${TITLE}.Text`,
  `${TITLE}.EncodeBlend`,
  `${TITLE}.PreviewBlend`,
  ...CAPTION_RECT.map((_, i) => `${TITLE}.Rect[${i}]`),
  `${TITLE}.TextAlign`,
];

const md5 = (s: string) =>
  createHash("md5").update(s).digest("hex").toUpperCase();

interface RpcReply {
  result?: unknown;
  session?: string | number;
  params?: { realm?: string; random?: string; encryption?: string };
}

/** Focal length at the widest zoom, from the maker, millimetres. */
const LENSES = new Map<string, Lens>([
  [
    "DH-SD3C405DB-GNY-A-PV",
    { wideMm: 2.7, teleMm: 13.5, wideF: 1.6, teleF: 3 },
  ],
]);

/** Models whose siren has been heard to work; others are not offered one. */
/** Models whose speaker has been heard to work from the talk stream. */
const SPEAKER_MODELS = new Set(["DH-SD3C405DB-GNY-A-PV"]);
/** Models whose white light has been seen to work. */
const LIGHT_MODELS = new Set(["DH-SD3C405DB-GNY-A-PV"]);
const SIREN_MODELS = new Set(["DH-SD3C405DB-GNY-A-PV"]);

const ZOOM_MIN = ZOOM_TABLE[0]![1];
const ZOOM_MAX = ZOOM_TABLE[ZOOM_TABLE.length - 1]![1];

export function zoomToArg(zoom: number): number {
  const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
  for (let i = 1; i < ZOOM_TABLE.length; i++) {
    const [a0, z0] = ZOOM_TABLE[i - 1]!;
    const [a1, z1] = ZOOM_TABLE[i]!;
    if (z <= z1) return Math.round(a0 + ((z - z0) / (z1 - z0)) * (a1 - a0));
  }
  return ZOOM_TABLE[ZOOM_TABLE.length - 1]![0];
}

export function argToZoom(arg: number): number {
  const a = Math.min(128, Math.max(1, arg));
  for (let i = 1; i < ZOOM_TABLE.length; i++) {
    const [a0, z0] = ZOOM_TABLE[i - 1]!;
    const [a1, z1] = ZOOM_TABLE[i]!;
    if (a <= a1) return z0 + ((a - a0) / (a1 - a0)) * (z1 - z0);
  }
  return ZOOM_MAX;
}

function parseKv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i > 0) out.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  return out;
}

function num(kv: Map<string, string>, key: string): number | undefined {
  const v = kv.get(key);
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

type Direction =
  | "Left"
  | "Right"
  | "Up"
  | "Down"
  | "LeftUp"
  | "LeftDown"
  | "RightUp"
  | "RightDown";

/** Dahua direction names: Left raises the pan angle, Down raises the tilt angle. */
function directionFor(pan: number, tilt: number): Direction | undefined {
  const h = pan > 0.001 ? "Left" : pan < -0.001 ? "Right" : "";
  const v = tilt > 0.001 ? "Down" : tilt < -0.001 ? "Up" : "";
  return (h + v || undefined) as Direction | undefined;
}

const level = (v: number) =>
  Math.min(8, Math.max(1, Math.round(Math.abs(v) * 8)));

export class DahuaDriver implements CameraDriver {
  private readonly base: string;
  private readonly client: DigestClient;
  /** Motion commands: they take as long as the move, so need a longer timeout. */
  private readonly motion: DigestClient;
  private cached: CameraCaps | undefined;
  private active: Direction | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  /** Keeps a siren stop from overtaking the start before it. */
  private sirenQueue: Promise<unknown> = Promise.resolve();
  /** The speaker volume as last set, so it is not set again for nothing. */
  private speakerVolume: number | undefined;
  /** Bumped by stop(): queued moves from before it are dropped. */
  private generation = 0;

  constructor(
    private readonly config: CameraConfig,
    private readonly opts: {
      timeoutMs?: number;
      moveTimeoutMs?: number;
      /** Where the talk stream is, when not the address on port 554. */
      rtspHost?: string;
      rtspPort?: number;
      paceMs?: number;
    } = {},
  ) {
    const base = /^https?:\/\//.test(config.address)
      ? config.address
      : `http://${config.address}`;
    this.base = base;
    const client = (timeoutMs: number) =>
      new DigestClient(base, config.user, config.password, timeoutMs);
    this.client = client(this.opts.timeoutMs ?? 4000);
    this.motion = client(this.opts.moveTimeoutMs ?? 30_000);
  }

  private async ptz(query: string, client = this.client): Promise<string> {
    const res = await client.request(`/cgi-bin/ptz.cgi?${query}`);
    if (res.status >= 400)
      throw new CameraError("http", `camera answered HTTP ${res.status}`);
    return res.body.toString("utf8");
  }

  /** Motion commands go one at a time, and are dropped if stop() came first. */
  private move(query: string, generation = this.generation): Promise<void> {
    const job = async () => {
      if (generation === this.generation) await this.ptz(query, this.motion);
    };
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async caps(): Promise<CameraCaps> {
    if (this.cached) return this.cached;
    const kv = parseKv(
      await this.ptz("action=getCurrentProtocolCaps&channel=1"),
    );
    const panMin = num(kv, "caps.PtzMotionRange.HorizontalAngle[0]");
    const panMax = num(kv, "caps.PtzMotionRange.HorizontalAngle[1]");
    const tiltMin = num(kv, "caps.PtzMotionRange.VerticalAngle[0]");
    const tiltMax = num(kv, "caps.PtzMotionRange.VerticalAngle[1]");
    if (
      panMin === undefined ||
      panMax === undefined ||
      tiltMin === undefined ||
      tiltMax === undefined
    ) {
      throw new CameraError(
        "protocol",
        "camera did not report its motion range",
      );
    }
    const limits: CameraLimits = {
      panMin,
      panMax,
      tiltMin,
      tiltMax,
      zoomMin: ZOOM_MIN,
      zoomMax: ZOOM_MAX,
      hfovWide: this.config.hfovWide ?? 60,
    };
    this.cached = {
      limits,
      feedback: "true",
      presets: kv.get("caps.Preset") === "true",
      presetMax: num(kv, "caps.PresetMax") ?? 300,
      maxPanSpeed: 30,
      maxTiltSpeed: 20,
      maxStepDegrees: MAX_STEP_DEGREES,
      snapshot: true,
    };
    return this.cached;
  }

  private async configManager(query: string): Promise<string> {
    const res = await this.client.request(
      `/cgi-bin/configManager.cgi?${query}`,
    );
    if (res.status >= 400)
      throw new CameraError("http", `camera answered HTTP ${res.status}`);
    return res.body.toString("utf8");
  }

  private async setConfig(settings: CaptionMemo): Promise<void> {
    const query = Object.entries(settings)
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join("&");
    const reply = await this.configManager(`action=setConfig&${query}`);
    if (!reply.startsWith("OK"))
      throw new CameraError("protocol", "camera refused the text overlay");
  }

  async captionPrepare(): Promise<CaptionMemo> {
    const text = await this.configManager("action=getConfig&name=VideoWidget");
    const memo: CaptionMemo = {};
    for (const line of text.split(/\r?\n/)) {
      const i = line.indexOf("=");
      const key = line.slice(0, i).replace(/^table\./, "");
      // Not trimmed: an empty title may be a single space.
      if (i > 0 && CAPTION_KEYS.includes(key)) memo[key] = line.slice(i + 1);
    }
    if (memo[`${WIDGET}.FontSize`] === undefined)
      throw new CameraError("protocol", "camera has no text overlay");
    return memo;
  }

  async caption(
    content: Caption | undefined,
    memo: CaptionMemo,
  ): Promise<CaptionMemo> {
    const font = `${WIDGET}.FontSize`;
    const settings: CaptionMemo = content
      ? {
          [`${TITLE}.Text`]: content.lines
            .map((l) => l.replaceAll("|", " "))
            .join("|"),
          [`${TITLE}.EncodeBlend`]: "true",
          [`${TITLE}.PreviewBlend`]: "true",
          ...Object.fromEntries(
            CAPTION_RECT.map((v, i) => [`${TITLE}.Rect[${i}]`, String(v)]),
          ),
          [`${TITLE}.TextAlign`]: "0",
          [font]: content.small ? String(SMALL_FONT) : (memo[font] ?? ""),
        }
      : memo;
    // The size goes first: text sent along with it is drawn in the old size.
    const { [font]: size, ...title } = settings;
    await this.setConfig({ [font]: size ?? "" });
    await this.setConfig(title);
    return memo;
  }

  async pose(): Promise<CameraPose> {
    const kv = parseKv(await this.ptz("action=getStatus&channel=1"));
    const pan = num(kv, "status.Postion[0]");
    const tilt = num(kv, "status.Postion[1]");
    if (pan === undefined || tilt === undefined) {
      throw new CameraError("protocol", "camera status has no position");
    }
    const zoomValue = num(kv, "status.ZoomValue");
    return {
      pan,
      tilt,
      zoom: zoomValue === undefined ? 1 : zoomValue / 100,
      moving: (kv.get("status.MoveStatus") ?? "Idle") !== "Idle",
    };
  }

  async moveAbsolute(target: {
    pan: number;
    tilt: number;
    zoom?: number;
  }): Promise<void> {
    // Taken before any await, so a stop() that follows this call cancels it.
    const generation = this.generation;
    const { limits } = await this.caps();
    if (!Number.isFinite(target.pan) || !Number.isFinite(target.tilt)) {
      throw new CameraError("range", "pan and tilt must be numbers");
    }
    if (
      target.pan < limits.panMin ||
      target.pan > limits.panMax ||
      target.tilt < limits.tiltMin ||
      target.tilt > limits.tiltMax
    ) {
      throw new CameraError("range", "target is outside the camera's limits");
    }
    const zoom = target.zoom ?? (await this.pose()).zoom;
    const arg3 = zoomToArg(zoom);
    const pan = Number(target.pan.toFixed(2));
    const tilt = Number(target.tilt.toFixed(2));
    this.active = undefined;
    await this.move(
      `action=start&channel=1&code=PositionABS&arg1=${pan}&arg2=${tilt}&arg3=${arg3}&arg4=0`,
      generation,
    );
  }

  async moveVelocity(velocity: { pan: number; tilt: number }): Promise<void> {
    const dir = directionFor(velocity.pan, velocity.tilt);
    if (!dir) {
      if (this.active) await this.stop();
      return;
    }
    // A stop() arriving while this waits must win over the move.
    let generation = this.generation;
    if (this.active && this.active !== dir) {
      generation += 1;
      await this.stop();
    }
    const horizontal = level(velocity.pan);
    const vertical = level(velocity.tilt);
    const single =
      dir === "Left" || dir === "Right" || dir === "Up" || dir === "Down";
    const arg1 = single ? 0 : vertical;
    const arg2 = dir === "Up" || dir === "Down" ? vertical : horizontal;
    this.active = dir;
    await this.move(
      `action=start&channel=1&code=${dir}&arg1=${arg1}&arg2=${arg2}&arg3=0`,
      generation,
    );
  }

  async stop(): Promise<void> {
    const code = this.active ?? "Up";
    this.active = undefined;
    this.generation += 1;
    await this.ptz(
      `action=stop&channel=1&code=${code}&arg1=0&arg2=0&arg3=0`,
      this.motion,
    );
  }

  async gotoPreset(token: string): Promise<void> {
    if (!/^[1-9]\d{0,3}$/.test(token)) {
      throw new CameraError("range", "preset must be a positive number");
    }
    this.active = undefined;
    await this.move(
      `action=start&channel=1&code=GotoPreset&arg1=0&arg2=${token}&arg3=0`,
    );
  }

  async snapshot(): Promise<{ contentType: string; data: Buffer }> {
    const res = await this.client.request("/cgi-bin/snapshot.cgi?channel=1");
    if (res.status >= 400)
      throw new CameraError("http", `camera answered HTTP ${res.status}`);
    return { contentType: res.contentType || "image/jpeg", data: res.body };
  }

  private async get(path: string): Promise<string> {
    const res = await this.client.request(`/cgi-bin/${path}`);
    if (res.status >= 400)
      throw new CameraError("http", `camera answered HTTP ${res.status}`);
    return res.body.toString("utf8");
  }

  private async model(): Promise<string> {
    const kv = parseKv(await this.get("magicBox.cgi?action=getDeviceType"));
    return kv.get("type") ?? "";
  }

  async hasLight(): Promise<boolean> {
    return LIGHT_MODELS.has(await this.model());
  }

  /** The white light; `Type=1`, as the siren is `Type=2`. */
  async light(on: boolean): Promise<void> {
    await this.get(
      `coaxialControlIO.cgi?action=control&channel=1&info[0].Type=1&info[0].IO=${on ? 1 : 2}&info[0].TriggerMode=2`,
    );
  }

  async hasSpeaker(): Promise<boolean> {
    return SPEAKER_MODELS.has(await this.model());
  }

  async speak(
    audio: Buffer,
    options: { volume: number; signal?: AbortSignal },
  ): Promise<void> {
    const volume = Math.min(100, Math.max(1, Math.round(options.volume)));
    if (this.speakerVolume !== volume) {
      await this.get(
        `configManager.cgi?action=setConfig&AudioOutputVolume%5B0%5D=${volume}`,
      );
      this.speakerVolume = volume;
    }
    await playTalk({
      host: this.opts.rtspHost ?? new URL(this.base).hostname,
      ...(this.opts.rtspPort !== undefined && { port: this.opts.rtspPort }),
      user: this.config.user,
      password: this.config.password,
      audio,
      ...(this.opts.paceMs !== undefined && { paceMs: this.opts.paceMs }),
      ...(options.signal && { signal: options.signal }),
    });
  }

  streamUrl(): string {
    const login = `${encodeURIComponent(this.config.user)}:${encodeURIComponent(this.config.password)}`;
    const host = this.opts.rtspHost ?? new URL(this.base).hostname;
    return `rtsp://${login}@${host}:${this.opts.rtspPort ?? 554}/cam/realmonitor?channel=1&subtype=0`;
  }

  async hasSiren(): Promise<boolean> {
    return SIREN_MODELS.has(await this.model());
  }

  async info(): Promise<CameraInfo> {
    const model = await this.model();
    const lens = LENSES.get(model);
    return {
      make: "Dahua",
      ...(model && { model }),
      ...(lens && { lens }),
    };
  }

  /** Plays the sound selected on the camera (its `Sound.AlarmSound`). */
  siren(on: boolean): Promise<void> {
    const job = async () => {
      await this.get(
        `coaxialControlIO.cgi?action=control&channel=1&info[0].Type=2&info[0].IO=${on ? 1 : 2}&info[0].TriggerMode=2`,
      );
    };
    const run = this.sirenQueue.then(job, job);
    this.sirenQueue = run.catch(() => undefined);
    return run;
  }

  private async rpc(
    path: string,
    body: Record<string, unknown>,
    timeoutMs = 4000,
  ): Promise<RpcReply> {
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const timeout = e instanceof Error && e.name === "TimeoutError";
      throw new CameraError(
        timeout ? "timeout" : "network",
        timeout ? "camera did not answer" : "camera unreachable",
      );
    }
    if (!res.ok)
      throw new CameraError("http", `camera answered HTTP ${res.status}`);
    return (await res.json().catch(() => ({}))) as RpcReply;
  }

  /**
   * The camera's "PTZ Reboot". The CGI interface has no such command, so this
   * goes through the JSON-RPC interface its own web page uses. Not to be
   * confused with `ptz.reset`, which restores factory defaults.
   */
  async restartPtz(): Promise<void> {
    const login = (password: string, extra: Record<string, unknown> = {}) => ({
      method: "global.login",
      params: {
        userName: this.config.user,
        password,
        clientType: "Web3.0",
        ...(password && { authorityType: "Default" }),
      },
      id: 1,
      ...extra,
    });
    const challenge = await this.rpc("/RPC2_Login", login(""));
    const { realm, random } = challenge.params ?? {};
    if (!realm || !random) {
      throw new CameraError("protocol", "camera offered no login challenge");
    }
    const secret = md5(
      `${this.config.user}:${random}:${md5(`${this.config.user}:${realm}:${this.config.password}`)}`,
    );
    const granted = await this.rpc(
      "/RPC2_Login",
      login(secret, { session: challenge.session }),
    );
    if (granted.result !== true) {
      throw new CameraError("auth", "camera refused the login");
    }
    const session = granted.session ?? challenge.session;
    const call = (
      method: string,
      params: unknown,
      extra: Record<string, unknown> = {},
      timeoutMs?: number,
    ) =>
      this.rpc(
        "/RPC2",
        { method, params, session, id: 2, ...extra },
        timeoutMs,
      );
    try {
      const instance = await call("ptz.factory.instance", { channel: 0 });
      if (typeof instance.result !== "number") {
        throw new CameraError("protocol", "camera offers no PTZ control");
      }
      this.active = undefined;
      this.generation += 1;
      const done = await call(
        "ptz.restartPtz",
        null,
        { object: instance.result },
        RESTART_TIMEOUT_MS,
      ).catch((e: unknown) => {
        // Delivered; a camera still busy after this long is on its own.
        if (e instanceof CameraError && e.code === "timeout") return undefined;
        throw e;
      });
      if (done && done.result === false) {
        throw new CameraError("protocol", "camera refused to restart PTZ");
      }
    } finally {
      await call("global.logout", null).catch(() => undefined);
    }
  }

  close(): void {
    this.cached = undefined;
  }
}
