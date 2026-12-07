import { createHash, randomBytes } from "node:crypto";
import { DigestClient } from "./digest-auth.js";
import { CameraError } from "./driver.js";

// The few ONVIF SOAP calls the driver needs, with WS-Security UsernameToken
// digest authentication. The token is stamped with the camera's clock, because
// cameras reject a "wrong" time and often have no time source.

const NAMESPACES = {
  s: "http://www.w3.org/2003/05/soap-envelope",
  tds: "http://www.onvif.org/ver10/device/wsdl",
  trt: "http://www.onvif.org/ver10/media/wsdl",
  tptz: "http://www.onvif.org/ver20/ptz/wsdl",
  tt: "http://www.onvif.org/ver10/schema",
  wsse: "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd",
  wsu: "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd",
};
const XMLNS = Object.entries(NAMESPACES)
  .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
  .join(" ");
const DIGEST_TYPE =
  "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest";
const DEVICE_PATH = "/onvif/device_service";

export const escapeXml = (s: string) =>
  s.replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );

export const unescapeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** Inner XML of the first element with this local name, whatever its prefix. */
export function element(xml: string, name: string): string | undefined {
  return new RegExp(
    `<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`,
  ).exec(xml)?.[1];
}

/** An attribute of the first element with this local name. */
export function attribute(
  xml: string,
  name: string,
  attr: string,
): string | undefined {
  const tag = new RegExp(`<(?:[\\w-]+:)?${name}\\s[^>]*>`).exec(xml)?.[0];
  return tag && new RegExp(`\\s${attr}="([^"]*)"`).exec(tag)?.[1];
}

export class SoapClient {
  private readonly http: DigestClient;
  /** Camera clock minus local clock, milliseconds. */
  private offset: number | undefined;

  constructor(
    baseUrl: string,
    private readonly user: string,
    private readonly password: string,
    timeoutMs: number,
    private readonly now: () => number,
  ) {
    this.http = new DigestClient(baseUrl, user, password, timeoutMs);
  }

  private async post(
    path: string,
    body: string,
    header: string,
  ): Promise<{ status: number; xml: string }> {
    const res = await this.http.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/soap+xml; charset=utf-8" },
      body: `<?xml version="1.0"?><s:Envelope ${XMLNS}>${header}<s:Body>${body}</s:Body></s:Envelope>`,
    });
    return { status: res.status, xml: res.body.toString("utf8") };
  }

  private async syncClock(): Promise<number> {
    const { xml } = await this.post(
      DEVICE_PATH,
      "<tds:GetSystemDateAndTime/>",
      "",
    );
    const utc = element(xml, "UTCDateTime") ?? "";
    const part = (name: string) => Number(element(utc, name));
    const camera = Date.UTC(
      part("Year"),
      part("Month") - 1,
      part("Day"),
      part("Hour"),
      part("Minute"),
      part("Second"),
    );
    this.offset = Number.isFinite(camera) ? camera - this.now() : 0;
    return this.offset;
  }

  private security(offset: number): string {
    const nonce = randomBytes(16);
    const created = new Date(this.now() + offset)
      .toISOString()
      .replace(/\.\d+Z$/, "Z");
    const digest = createHash("sha1")
      .update(nonce)
      .update(created + this.password)
      .digest("base64");
    return (
      `<s:Header><wsse:Security><wsse:UsernameToken>` +
      `<wsse:Username>${escapeXml(this.user)}</wsse:Username>` +
      `<wsse:Password Type="${DIGEST_TYPE}">${digest}</wsse:Password>` +
      `<wsse:Nonce>${nonce.toString("base64")}</wsse:Nonce>` +
      `<wsu:Created>${created}</wsu:Created>` +
      `</wsse:UsernameToken></wsse:Security></s:Header>`
    );
  }

  /** Call one operation; retries once with a re-read camera clock if rejected. */
  async call(path: string, body: string): Promise<string> {
    let offset = this.offset ?? (await this.syncClock());
    for (let attempt = 0; ; attempt++) {
      const res = await this.post(path, body, this.security(offset));
      if (res.status < 400) return res.xml;
      if (/NotAuthorized/i.test(res.xml)) {
        if (attempt === 0) {
          offset = await this.syncClock();
          continue;
        }
        throw new CameraError("auth", "camera rejected the credentials");
      }
      throw new CameraError("http", `camera answered HTTP ${res.status}`);
    }
  }

  /** A plain authenticated GET, for snapshot URIs. */
  get(pathAndQuery: string) {
    return this.http.request(pathAndQuery);
  }
}
