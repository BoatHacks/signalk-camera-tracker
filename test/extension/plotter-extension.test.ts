import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildManifest,
  registerPlotterExtension,
  type ResourceProviderHost,
} from "../../src/extension/plotter-extension.js";

type Provider = Parameters<
  NonNullable<ResourceProviderHost["registerResourceProvider"]>
>[0];

describe("plotter extension", () => {
  const manifest = buildManifest("1.2.3");

  it("points only at pages that exist", () => {
    const urls = [...manifest.panels, ...manifest.background].map((e) => e.url);
    for (const url of urls) {
      expect(
        existsSync(
          url.replace("/signalk-camera-tracker", "public").replace(/\?.*/, ""),
        ),
        url,
      ).toBe(true);
    }
  });

  it("shows the webapp itself as the panel", () => {
    expect(manifest.panels[0]!.url).toBe(
      "/signalk-camera-tracker/index.html?panel",
    );
  });

  it("refers only to ids it declares", () => {
    const panels = manifest.panels.map((p) => p.id);
    for (const entry of [...manifest.buttons, ...manifest.actions]) {
      expect(panels).toContain(entry.action.panel);
    }
    const style = manifest.overlays[0]!.style;
    for (const layer of style.layers) {
      expect(Object.keys(style.sources)).toContain(layer.source);
    }
  });

  it("is listed as a read-only resource while the plugin runs", async () => {
    let provider: Provider | undefined;
    let running = true;
    registerPlotterExtension(
      { registerResourceProvider: (p) => (provider = p) },
      "1.2.3",
      () => running,
    );
    expect(provider!.type).toBe("plotterExtensions");
    expect(await provider!.methods.listResources({})).toHaveProperty(
      "signalk-camera-tracker",
    );
    await expect(provider!.methods.setResource("x", {})).rejects.toThrow();
    running = false;
    expect(await provider!.methods.listResources({})).toEqual({});
  });

  it("does nothing on a server without resource providers", () => {
    expect(() => registerPlotterExtension({}, "1", () => true)).not.toThrow();
  });
});
