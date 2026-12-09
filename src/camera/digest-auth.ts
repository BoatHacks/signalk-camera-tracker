import { createHash, randomBytes } from "node:crypto";
import { CameraError } from "./driver.js";

// A small HTTP digest-authentication client (RFC 7616, MD5, qop=auth) over
// Node's fetch, with a hard per-request timeout. Cameras need this and the
// request timeout matters: some stall under load (SPEC.md §1.2).

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

export interface Challenge {
  realm: string;
  nonce: string;
  opaque?: string;
  qop?: string;
}

export interface DigestResponse {
  status: number;
  body: Buffer;
  contentType: string;
}

export function parseChallenge(header: string | null): Challenge | undefined {
  if (!header) return undefined;
  const m = /Digest\s+(.*)$/i.exec(header);
  if (!m) return undefined;
  const fields: Record<string, string> = {};
  for (const kv of m[1]!.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)) {
    fields[kv[1]!.toLowerCase()] = kv[2] ?? kv[3] ?? "";
  }
  if (!fields.realm || !fields.nonce) return undefined;
  const challenge: Challenge = { realm: fields.realm, nonce: fields.nonce };
  if (fields.opaque) challenge.opaque = fields.opaque;
  // The server may offer several qop values; "auth" is the one we speak.
  if (
    fields.qop
      ?.split(",")
      .map((q) => q.trim())
      .includes("auth")
  )
    challenge.qop = "auth";
  return challenge;
}

/** The Authorization header answering a challenge, for HTTP and for RTSP. */
export function digestAuthorization(
  user: string,
  password: string,
  c: Challenge,
  method: string,
  uri: string,
): string {
  const nc = "00000001";
  const cnonce = randomBytes(8).toString("hex");
  const ha1 = md5(`${user}:${c.realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  const response = c.qop
    ? md5(`${ha1}:${c.nonce}:${nc}:${cnonce}:${c.qop}:${ha2}`)
    : md5(`${ha1}:${c.nonce}:${ha2}`);
  const parts = [
    `username="${user}"`,
    `realm="${c.realm}"`,
    `nonce="${c.nonce}"`,
    `uri="${uri}"`,
    `response="${response}"`,
  ];
  if (c.qop) parts.push(`qop=${c.qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  if (c.opaque) parts.push(`opaque="${c.opaque}"`);
  return `Digest ${parts.join(", ")}`;
}

/**
 * Every request answers a challenge of its own, which costs a round trip.
 * Sharing a nonce between requests made at the same time got about 7 % of them
 * refused as "rejected the credentials" (DH-SD3C405DB, four to eight at a
 * time); with a challenge each there were none.
 */
export class DigestClient {
  constructor(
    private readonly baseUrl: string,
    private readonly user: string,
    private readonly password: string,
    private readonly timeoutMs = 4000,
  ) {}

  private authorization(c: Challenge, method: string, uri: string): string {
    return digestAuthorization(this.user, this.password, c, method, uri);
  }

  async request(
    pathAndQuery: string,
    init: {
      method?: string;
      body?: string;
      headers?: Record<string, string>;
    } = {},
  ): Promise<DigestResponse> {
    const url = new URL(pathAndQuery, this.baseUrl);
    const uri = url.pathname + url.search;
    const method = init.method ?? "GET";

    let challenge: Challenge | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers: Record<string, string> = { ...init.headers };
      if (challenge) {
        headers.Authorization = this.authorization(challenge, method, uri);
      }
      let res: Response;
      let body: Buffer;
      try {
        const fetchInit: RequestInit = {
          method,
          headers,
          signal: AbortSignal.timeout(this.timeoutMs),
        };
        if (init.body !== undefined) fetchInit.body = init.body;
        res = await fetch(url, fetchInit);
        body = Buffer.from(await res.arrayBuffer());
      } catch (e) {
        const name = e instanceof Error ? e.name : "";
        if (name === "TimeoutError" || name === "AbortError") {
          throw new CameraError(
            "timeout",
            `camera did not answer within ${this.timeoutMs} ms`,
          );
        }
        throw new CameraError("network", "camera is not reachable");
      }
      if (res.status === 401) {
        const fresh = parseChallenge(res.headers.get("www-authenticate"));
        if (!fresh || attempt === 1) {
          throw new CameraError("auth", "camera rejected the credentials");
        }
        challenge = fresh;
        continue;
      }
      return {
        status: res.status,
        body,
        contentType: res.headers.get("content-type") ?? "",
      };
    }
    throw new CameraError("auth", "camera rejected the credentials");
  }
}
