// @vitest-environment happy-dom
/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

// The page on a server with no camera configured yet.

describe("webapp without cameras", () => {
  it("says what to do instead of showing an empty page", async () => {
    const html = readFileSync("public/index.html", "utf8");
    document.body.innerHTML = /<body>([\s\S]*)<\/body>/
      .exec(html)![1]!
      .replace(/<script[\s\S]*?<\/script>/g, "");
    vi.stubGlobal("fetch", () =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve([]),
      }),
    );
    const script = "../../public/app.js";
    await import(script); // resolves once the cameras have been loaded
    expect(document.getElementById("message")!.textContent).toContain(
      "No cameras configured",
    );
    expect(document.querySelector("main")!.hidden).toBe(true);
  });
});
