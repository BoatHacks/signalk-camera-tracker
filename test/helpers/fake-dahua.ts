import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

export interface FakeDahua {
  /** host:port to configure the driver with */
  address: string;
  /** Every authenticated request path+query received, in order. */
  requests: string[];
  /** JSON-RPC methods called, in order. */
  rpc: string[];
  /** Number of 401 challenges issued. */
  challenges: () => number;
  /** Change the model the camera identifies itself as. */
  setModel(name: string): void;
  /** Replace the body served for getStatus. */
  setStatus(text: string): void;
  /** Make the next request answer with this HTTP status (once). */
  failNext(status: number): void;
  /** Delay the next response by ms (once). */
  delayNext(ms: number): void;
  close(): Promise<void>;
}

function parseAuth(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of header
    .replace(/^Digest\s+/i, "")
    .matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)) {
    out[m[1]!] = m[2] ?? m[3] ?? "";
  }
  return out;
}

export async function startFakeDahua(
  user = "tester",
  password = "s3cret",
  fixtureDir = new URL("../fixtures/dahua/", import.meta.url),
): Promise<FakeDahua> {
  const realm = "Login to FAKE";
  const nonce = "abc123nonce";
  let challenges = 0;
  let status = readFileSync(new URL("getStatus.txt", fixtureDir), "utf8");
  const caps = readFileSync(
    new URL("getCurrentProtocolCaps.txt", fixtureDir),
    "utf8",
  );
  let failStatus: number | undefined;
  let model = "DH-SD3C405DB-GNY-A-PV";
  let delayMs = 0;
  const requests: string[] = [];
  const rpc: string[] = [];
  const upper = (s: string) => md5(s).toUpperCase();
  const answer = upper(`${user}:42:${upper(`${user}:${realm}:${password}`)}`);

  const server: Server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (url.startsWith("/RPC2")) {
      let text = "";
      req.on("data", (chunk: Buffer) => (text += chunk.toString()));
      req.on("end", () => {
        const { method, params } = JSON.parse(text) as {
          method: string;
          params: { password?: string } | null;
        };
        rpc.push(method);
        const reply = (value: unknown) => res.end(JSON.stringify(value));
        if (method === "global.login") {
          if (!params?.password) {
            return reply({
              result: false,
              session: "s1",
              params: { realm, random: "42", encryption: "Default" },
            });
          }
          return reply({ result: params.password === answer, session: "s1" });
        }
        reply({ result: method === "ptz.factory.instance" ? 7 : true });
      });
      return;
    }
    const auth = req.headers.authorization;
    const unauthorized = () => {
      challenges++;
      res.writeHead(401, {
        "WWW-Authenticate": `Digest realm="${realm}", qop="auth", nonce="${nonce}", opaque="op"`,
      });
      res.end();
    };
    if (!auth || !/^Digest /i.test(auth)) return unauthorized();
    const a = parseAuth(auth);
    const expected = md5(
      `${md5(`${user}:${realm}:${password}`)}:${nonce}:${a.nc}:${a.cnonce}:auth:${md5(`${req.method}:${a.uri}`)}`,
    );
    if (a.username !== user || a.uri !== url || a.response !== expected)
      return unauthorized();

    requests.push(url);
    const respond = () => {
      if (failStatus) {
        const s = failStatus;
        failStatus = undefined;
        res.writeHead(s);
        return res.end("error");
      }
      if (url.includes("getCurrentProtocolCaps")) return res.end(caps);
      if (url.includes("getConfig&name=VideoWidget"))
        return res.end(
          [
            "FontSize=10",
            "CustomTitle[1].EncodeBlend=false",
            "CustomTitle[1].PreviewBlend=false",
            "CustomTitle[1].Rect[0]=5321",
            "CustomTitle[1].Rect[1]=7450",
            "CustomTitle[1].Rect[2]=7942",
            "CustomTitle[1].Rect[3]=7888",
            "CustomTitle[1].Text= ",
            "CustomTitle[1].TextAlign=2",
          ]
            .map((line) => `table.VideoWidget[0].${line}\r\n`)
            .join(""),
        );
      if (url.includes("getDeviceType")) return res.end(`type=${model}\r\n`);
      if (url.includes("action=getStatus")) return res.end(status);
      if (url.includes("snapshot.cgi")) {
        res.writeHead(200, { "Content-Type": "image/jpeg" });
        return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      }
      res.end("OK\r\n");
    };
    if (delayMs) {
      const d = delayMs;
      delayMs = 0;
      setTimeout(respond, d);
    } else respond();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    address: `127.0.0.1:${port}`,
    requests,
    rpc,
    challenges: () => challenges,
    setModel: (name) => {
      model = name;
    },
    setStatus: (t) => {
      status = t;
    },
    failNext: (s) => {
      failStatus = s;
    },
    delayNext: (ms) => {
      delayMs = ms;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
