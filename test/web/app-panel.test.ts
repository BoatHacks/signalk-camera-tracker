// @vitest-environment happy-dom
/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { ensureLocalStorage } from "../helpers/storage.js";
import { beforeAll, describe, expect, it, vi } from "vitest";

// The same page as Freeboard's side panel: a narrow frame, sandboxed without
// new windows, dialogs or downloads.

const posts: { path: string; body: unknown }[] = [];
const session = { cameraId: "mast", state: "idle", updatedAt: 0 };
const camera = (id: string, name: string) => ({
  id,
  name,
  mounting: { panSign: 1 },
  session,
});

function reply(path: string, body: unknown): unknown {
  if (path === "/cameras") {
    return [camera("mast", "Mast"), camera("stern", "Stern")];
  }
  if (path === "/targets") return [];
  if (path.startsWith("/videos") && body === undefined) return [];
  if (path.startsWith("/pictures") && body === undefined) {
    return [{ id: "2026-12-08/120000-000-mast.jpg", reason: "button" }];
  }
  return session;
}

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;

const fromHost = (msg: object) =>
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { bus: "plotterExt/1", msg },
      origin: window.location.origin,
      source: window.parent,
    }),
  );

beforeAll(async () => {
  ensureLocalStorage();
  (
    window as unknown as { happyDOM: { setURL(url: string): void } }
  ).happyDOM.setURL("http://boat/signalk-camera-tracker/index.html?panel");
  window.localStorage.setItem("cameraTracker.camera", "stern");
  const html = readFileSync("public/index.html", "utf8");
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/
    .exec(html)![1]!
    .replace(/<script[\s\S]*?<\/script>/g, "");
  vi.stubGlobal("fetch", (url: string, init?: { body?: string }) => {
    const path = url.replace("/plugins/signalk-camera-tracker", "");
    const body: unknown = init?.body ? JSON.parse(init.body) : undefined;
    if (body !== undefined) posts.push({ path, body });
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(reply(path, body)),
    });
  });
  // The sandbox answers every dialog with "no".
  vi.stubGlobal("confirm", () => false);
  window.confirm = () => false;
  const script = "../../public/app.js";
  await import(script);
  await vi.waitFor(() => expect(el("cameras").children).toHaveLength(2));
});

describe("webapp in Freeboard's panel", () => {
  it("marks itself as embedded and keeps the last camera", () => {
    expect(document.body.classList.contains("embedded")).toBe(true);
    const pressed = el("cameras").querySelector('[aria-pressed="true"]')!;
    expect(pressed.textContent).toBe("Stern");
  });

  it("tracks what was chosen on the chart", async () => {
    await vi.waitFor(() => {
      fromHost({
        method: "bus.handshake",
        params: {
          context: {
            invocation: {
              target: { kind: "position", position: [0.6, 40.6] },
            },
          },
        },
      });
      expect(posts.map((p) => p.path)).toContain("/cameras/stern/track");
    });
    expect(posts.find((p) => p.path === "/cameras/stern/track")!.body).toEqual({
      target: {
        kind: "position",
        position: { latitude: 40.6, longitude: 0.6 },
      },
      zoom: "auto",
    });
  });

  it("offers no link or download that the sandbox would swallow", async () => {
    el("tab-pictures").click();
    await vi.waitFor(() =>
      expect(el("pictures").querySelector("img")).not.toBeNull(),
    );
    expect(el("pictures").querySelector("a")).toBeNull();
  });

  it("confirms a deletion with a second tap instead of a dialog", async () => {
    const remove = () =>
      [...el("pictures").querySelectorAll("button")].find((b) =>
        /delete/i.test(b.textContent),
      )!;
    const deletions = () => posts.filter((p) => p.path.endsWith("/delete"));
    remove().click();
    expect(remove().textContent).toBe("Tap again to delete");
    expect(deletions()).toHaveLength(0);
    remove().click();
    await vi.waitFor(() => expect(deletions()).toHaveLength(1));
  });
});
