import { connect, type Socket } from "node:net";
import { digestAuthorization, parseChallenge } from "../camera/digest-auth.js";
import { CameraError } from "../camera/driver.js";
import { ALAW_SILENCE } from "./alaw.js";
import { dhavFrame, interleaved } from "./dhav.js";

// Plays audio through a Dahua camera's speaker over its talk stream
// (docs/camera-findings.md, "Live audio"): RTSP over TCP, digest authentication,
// then DHAV frames paced in real time.

/** Bytes of A-law at 8000 samples a second in one frame: 80 ms. */
const FRAME_BYTES = 640;
const SEND_TRACK = 5;
const TRACKS = [1, 3, SEND_TRACK];

export interface TalkOptions {
  host: string;
  port?: number;
  user: string;
  password: string;
  /** G.711 A-law, 8000 samples a second. */
  audio: Buffer;
  /** Time between frames; 80 ms is real time. */
  paceMs?: number;
  /** Frames sent ahead of real time, so the camera has audio in hand. */
  leadFrames?: number;
  /** For each step of the exchange. */
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => Date;
}

interface Reply {
  status: number;
  headers: Record<string, string>;
}

class RtspConnection {
  private buffer = Buffer.alloc(0);
  private waiting?: () => void;
  private failure?: CameraError;
  private cseq = 0;

  private constructor(
    private readonly socket: Socket,
    private readonly options: TalkOptions,
  ) {
    socket.on("data", (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.waiting?.();
    });
    socket.on("error", () => this.fail("network", "camera is not reachable"));
    socket.on("close", () =>
      this.fail("network", "camera closed the connection"),
    );
  }

  static async open(options: TalkOptions): Promise<RtspConnection> {
    const timeoutMs = options.timeoutMs ?? 4000;
    const socket = await new Promise<Socket>((resolve, reject) => {
      const s = connect({ host: options.host, port: options.port ?? 554 });
      const timer = setTimeout(() => {
        s.destroy();
        reject(new CameraError("timeout", "camera did not answer"));
      }, timeoutMs);
      s.once("connect", () => {
        clearTimeout(timer);
        resolve(s);
      });
      s.once("error", () => {
        clearTimeout(timer);
        reject(new CameraError("network", "camera is not reachable"));
      });
    });
    return new RtspConnection(socket, options);
  }

  private fail(code: "network", message: string) {
    this.failure ??= new CameraError(code, message);
    this.waiting?.();
  }

  private async read(): Promise<Reply> {
    const timeoutMs = this.options.timeoutMs ?? 4000;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const end = this.buffer.indexOf("\r\n\r\n");
      if (end >= 0) {
        const head = this.buffer.subarray(0, end).toString("latin1");
        const [first = "", ...lines] = head.split("\r\n");
        const headers: Record<string, string> = {};
        for (const line of lines) {
          const i = line.indexOf(":");
          if (i > 0) {
            headers[line.slice(0, i).trim().toLowerCase()] = line
              .slice(i + 1)
              .trim();
          }
        }
        const bodyLength = Number(headers["content-length"] ?? 0) || 0;
        if (this.buffer.length >= end + 4 + bodyLength) {
          this.buffer = this.buffer.subarray(end + 4 + bodyLength);
          return { status: Number(first.split(" ")[1]), headers };
        }
      }
      if (this.failure) throw this.failure;
      const left = deadline - Date.now();
      if (left <= 0) {
        throw new CameraError("timeout", "camera did not answer");
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiting = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.waiting = undefined;
    }
  }

  private send(
    method: string,
    url: string,
    headers: Record<string, string>,
    authorization?: string,
  ) {
    const lines = [`${method} ${url} RTSP/1.0`, `CSeq: ${++this.cseq}`];
    for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
    if (authorization) lines.push(`Authorization: ${authorization}`);
    this.socket.write(`${lines.join("\r\n")}\r\n\r\n`);
  }

  /** Each request answers a challenge of its own, as the HTTP client does. */
  async request(
    method: string,
    url: string,
    headers: Record<string, string> = {},
  ): Promise<Reply> {
    this.send(method, url, headers);
    let reply = await this.read();
    if (reply.status === 401) {
      const challenge = parseChallenge(
        reply.headers["www-authenticate"] ?? null,
      );
      if (!challenge) {
        throw new CameraError("auth", "camera rejected the credentials");
      }
      this.send(
        method,
        url,
        headers,
        digestAuthorization(
          this.options.user,
          this.options.password,
          challenge,
          method,
          url,
        ),
      );
      reply = await this.read();
      if (reply.status === 401) {
        throw new CameraError("auth", "camera rejected the credentials");
      }
    }
    if (reply.status < 200 || reply.status >= 300) {
      throw new CameraError("protocol", `camera answered ${reply.status}`);
    }
    return reply;
  }

  write(data: Buffer) {
    if (this.failure) throw this.failure;
    this.socket.write(data);
  }

  close() {
    this.socket.destroy();
  }
}

/** Wait for a time, or for the signal. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });
}

/** Play audio through the camera's speaker; resolves when it has been sent. */
export async function playTalk(options: TalkOptions): Promise<void> {
  if (options.audio.length === 0) return;
  const paceMs = options.paceMs ?? 80;
  const lead = options.leadFrames ?? 4;
  const now = options.now ?? (() => new Date());
  const port = options.port ?? 554;
  const base = `rtsp://${options.host}:${port}/cam/realmonitor?channel=1&subtype=5&proto=Private3`;

  const rtsp = await RtspConnection.open(options);
  try {
    await rtsp.request("DESCRIBE", base, {
      Accept: "application/sdp",
      Require: "www.onvif.org/ver20/backchannel",
    });
    let session: string | undefined;
    for (const track of TRACKS) {
      const reply = await rtsp.request("SETUP", `${base}/trackID=${track}`, {
        Transport: `DH/AVP/TCP;unicast;interleaved=${track * 2}-${track * 2 + 1}`,
        ...(session && { Session: session }),
      });
      session ??= reply.headers.session?.split(";")[0];
    }
    const sessionHeader: Record<string, string> = session
      ? { Session: session }
      : {};
    await rtsp.request("PLAY", base, { ...sessionHeader, Range: "npt=0.000-" });

    const started = Date.now();
    const frames = Math.ceil(options.audio.length / FRAME_BYTES);
    for (let i = 0; i < frames && !options.signal?.aborted; i++) {
      const payload = Buffer.alloc(FRAME_BYTES, ALAW_SILENCE);
      options.audio.copy(payload, 0, i * FRAME_BYTES, (i + 1) * FRAME_BYTES);
      rtsp.write(
        interleaved(
          SEND_TRACK * 2,
          dhavFrame({ sequence: i, time: now(), payload }),
        ),
      );
      await pause(
        started + (i + 1 - lead) * paceMs - Date.now(),
        options.signal,
      );
    }
    // What was sent ahead is still to be played.
    await pause(lead * paceMs, options.signal);
    await rtsp.request("TEARDOWN", base, sessionHeader).catch(() => undefined);
  } finally {
    rtsp.close();
  }
}
