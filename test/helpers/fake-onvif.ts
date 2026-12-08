import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// A stand-in ONVIF camera that answers with responses recorded from the
// reference camera and checks the WS-Security password digest.

const fixture = (name: string) =>
  readFileSync(
    new URL(`../fixtures/onvif/${name}.xml`, import.meta.url),
    "utf8",
  );

const envelope = (body: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${body}</s:Body></s:Envelope>`;

export interface FakeOnvif {
  address: string;
  /** SOAP operations received, with their request bodies. */
  calls: { action: string; body: string; path: string }[];
  /** The WS-Security `Created` value of the last authenticated call. */
  lastCreated: () => string;
  close(): Promise<void>;
}

export async function startFakeOnvif(
  user = "tester",
  password = "s3cret",
): Promise<FakeOnvif> {
  const calls: FakeOnvif["calls"] = [];
  let created = "";
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      if (req.url?.startsWith("/onvif/snapshot")) {
        res.writeHead(200, { "Content-Type": "image/jpeg" });
        return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      }
      const xml = Buffer.concat(chunks).toString("utf8");
      const action =
        /<s:Body>\s*<(?:\w+:)?([A-Za-z]+)/.exec(xml)?.[1] ?? "unknown";
      calls.push({ action, body: xml, path: req.url ?? "" });
      if (action !== "GetSystemDateAndTime") {
        const get = (tag: string) =>
          new RegExp(`<wsse:${tag}(?:\\s[^>]*)?>([^<]*)<`).exec(xml)?.[1] ?? "";
        created = /<wsu:Created>([^<]*)</.exec(xml)?.[1] ?? "";
        const digest = createHash("sha1")
          .update(Buffer.from(get("Nonce"), "base64"))
          .update(created + password)
          .digest("base64");
        if (get("Username") !== user || get("Password") !== digest) {
          res.writeHead(400);
          return res.end(
            envelope(
              "<s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>ter:NotAuthorized</s:Value></s:Subcode></s:Code></s:Fault>",
            ),
          );
        }
      }
      const recorded = [
        "GetSystemDateAndTime",
        "GetCapabilities",
        "GetProfiles",
        "GetStatus",
        "GetSnapshotUri",
      ];
      if (action === "CreateOSD") {
        const token = `OSD${calls.filter((c) => c.action === action).length}`;
        return res.end(
          envelope(
            `<CreateOSDResponse><OSDToken>${token}</OSDToken></CreateOSDResponse>`,
          ),
        );
      }
      res.end(
        recorded.includes(action)
          ? fixture(action)
          : envelope(`<${action}Response/>`),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    address: `127.0.0.1:${port}`,
    calls,
    lastCreated: () => created,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
