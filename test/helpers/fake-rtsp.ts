import { createHash } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";

// A camera's talk stream as far as the plugin uses it (docs/camera-findings.md,
// "Live audio"): RTSP over TCP with digest authentication, then interleaved
// frames with a 4-byte length.

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

export interface RtspRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  authorized: boolean;
}

export interface InterleavedFrame {
  channel: number;
  data: Buffer;
}

export interface FakeRtsp {
  port: number;
  requests: RtspRequest[];
  frames: InterleavedFrame[];
  /** Methods in the order answered with a success. */
  methods: () => string[];
  close(): Promise<void>;
}

export interface FakeRtspOptions {
  user?: string;
  password?: string;
  /** Answer 401 to everything, whatever the credentials. */
  rejectAll?: boolean;
  /** Read everything and answer nothing. */
  silent?: boolean;
}

const REALM = "Login to fake";

export async function startFakeRtsp(
  options: FakeRtspOptions = {},
): Promise<FakeRtsp> {
  const user = options.user ?? "admin";
  const password = options.password ?? "secret";
  const requests: RtspRequest[] = [];
  const frames: InterleavedFrame[] = [];
  const sockets = new Set<Socket>();
  let nonceCounter = 0;

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    let buffer = Buffer.alloc(0);
    let nonce = "";

    const reply = (
      cseq: string,
      status: string,
      extra: Record<string, string> = {},
    ) => {
      const lines = [`RTSP/1.0 ${status}`, `CSeq: ${cseq}`];
      for (const [k, v] of Object.entries(extra)) lines.push(`${k}: ${v}`);
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    };

    const verified = (req: RtspRequest): boolean => {
      const header = req.headers.authorization;
      if (!header || options.rejectAll) return false;
      const field = (name: string) =>
        new RegExp(`${name}="?([^",]*)"?`).exec(header)?.[1] ?? "";
      if (field("username") !== user || field("nonce") !== nonce) return false;
      const ha1 = md5(`${user}:${REALM}:${password}`);
      const ha2 = md5(`${req.method}:${field("uri")}`);
      const expected = header.includes("qop=")
        ? md5(`${ha1}:${nonce}:${field("nc")}:${field("cnonce")}:auth:${ha2}`)
        : md5(`${ha1}:${nonce}:${ha2}`);
      return field("response") === expected;
    };

    const handle = (text: string) => {
      const [first = "", ...rest] = text.split("\r\n");
      const [method = "", url = ""] = first.split(" ");
      const headers: Record<string, string> = {};
      for (const line of rest) {
        const i = line.indexOf(":");
        if (i > 0) {
          headers[line.slice(0, i).trim().toLowerCase()] = line
            .slice(i + 1)
            .trim();
        }
      }
      const req: RtspRequest = { method, url, headers, authorized: false };
      req.authorized = verified(req);
      requests.push(req);
      if (options.silent) return;
      const cseq = headers.cseq ?? "0";
      if (!req.authorized) {
        nonce = `nonce${++nonceCounter}`;
        reply(cseq, "401 Unauthorized", {
          "WWW-Authenticate": `Digest realm="${REALM}", nonce="${nonce}", qop="auth"`,
        });
        return;
      }
      if (method === "DESCRIBE") {
        const sdp = "v=0\r\ns=fake\r\n";
        socket.write(
          `RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nContent-Type: application/sdp\r\nContent-Length: ${sdp.length}\r\n\r\n${sdp}`,
        );
      } else if (method === "SETUP") {
        reply(cseq, "200 OK", {
          Session: "4711;timeout=60",
          Transport: headers.transport ?? "",
        });
      } else if (method === "PLAY") {
        reply(cseq, "200 OK", { Session: "4711" });
      } else {
        reply(cseq, "200 OK");
      }
    };

    const pump = () => {
      for (;;) {
        if (buffer.length === 0) return;
        if (buffer[0] === 0x24) {
          if (buffer.length < 6) return;
          const length = buffer.readUInt32BE(2);
          if (buffer.length < 6 + length) return;
          frames.push({
            channel: buffer[1]!,
            data: Buffer.from(buffer.subarray(6, 6 + length)),
          });
          buffer = buffer.subarray(6 + length);
          continue;
        }
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) return;
        handle(buffer.subarray(0, end).toString("latin1"));
        buffer = buffer.subarray(end + 4);
      }
    };

    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      pump();
    });
  });

  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    port,
    requests,
    frames,
    methods: () => requests.filter((r) => r.authorized).map((r) => r.method),
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
