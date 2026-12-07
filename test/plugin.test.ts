import { describe, expect, it, vi } from "vitest";
import plugin from "../src/index.js";

function fakeApp() {
  return {
    debug: vi.fn(),
    error: vi.fn(),
    setPluginStatus: vi.fn(),
    setPluginError: vi.fn(),
    selfContext: "vessels.urn:mrn:imo:mmsi:111111111",
    getSelfPath: vi.fn(),
    getPath: vi.fn(),
    handleMessage: vi.fn(),
    registerPutHandler: vi.fn(),
    getDataDirPath: () => "/nonexistent",
    setDefaultMetadata: vi.fn(() => Promise.resolve()),
  };
}

describe("plugin entry", () => {
  it("has the Signal K plugin shape", () => {
    const p = plugin(fakeApp());
    expect(p.id).toBe("signalk-camera-tracker");
    expect(typeof p.name).toBe("string");
    expect(typeof p.start).toBe("function");
    expect(typeof p.stop).toBe("function");
    expect(typeof p.schema).toBe("function");
    const schema: unknown = (p.schema as () => object)();
    expect(schema).toMatchObject({ type: "object" });
  });

  it("starts with default settings and reports status", () => {
    const app = fakeApp();
    const p = plugin(app);
    p.start({}, () => {});
    expect(app.setPluginStatus).toHaveBeenCalled();
    expect(app.setPluginError).not.toHaveBeenCalled();
  });

  it("reports how many cameras are configured", () => {
    const app = fakeApp();
    const p = plugin(app);
    p.start(
      {
        cameras: [
          {
            id: "a",
            name: "A",
            backend: "onvif",
            address: "10.0.0.5",
            user: "u",
            password: "p",
          },
        ],
      },
      () => {},
    );
    expect(String(app.setPluginStatus.mock.calls[0]?.[0])).toMatch(/1 camera/);
  });

  it("describes the units of what it publishes", () => {
    const app = fakeApp();
    plugin(app).start(
      { cameras: [{ id: "a", backend: "onvif", address: "10.0.0.5" }] },
      () => {},
    );
    expect(app.setDefaultMetadata).toHaveBeenCalledWith(
      "sensors.cameraTracker.a.range",
      { units: "m", displayUnits: { category: "distance" } },
    );
  });

  it("logs config warnings without exposing passwords", () => {
    const app = fakeApp();
    const p = plugin(app);
    p.start({ cameras: [{ id: "", password: "hunter2" }] }, () => {});
    expect(app.debug).toHaveBeenCalled();
    const logged = JSON.stringify([
      ...app.debug.mock.calls,
      ...app.error.mock.calls,
    ]);
    expect(logged).not.toContain("hunter2");
  });

  it("stops cleanly, also when never started", () => {
    const app = fakeApp();
    const p = plugin(app);
    expect(() => p.stop()).not.toThrow();
    p.start({}, () => {});
    expect(() => p.stop()).not.toThrow();
  });

  const configured = {
    cameras: [{ id: "mast", backend: "dahua", address: "127.0.0.1:1" }],
  };

  it("registers track, stop and home PUT handlers per camera", () => {
    const app = fakeApp();
    const p = plugin(app);
    p.start(configured, () => {});
    expect(
      app.registerPutHandler.mock.calls.map((c) => c[1] as string),
    ).toEqual([
      "sensors.cameraTracker.mast.track",
      "sensors.cameraTracker.mast.stop",
      "sensors.cameraTracker.mast.home",
    ]);
    void p.stop();
  });

  it("answers a track PUT and rejects a malformed one", () => {
    const app = fakeApp();
    const p = plugin(app);
    p.start(configured, () => {});
    const track = app.registerPutHandler.mock.calls[0]![2] as (
      context: string,
      path: string,
      value: unknown,
      done: () => void,
    ) => unknown;
    const run = (value: unknown) => track("vessels.self", "p", value, () => {});
    expect(run({})).toMatchObject({ state: "COMPLETED", statusCode: 400 });
    expect(run({ target: { kind: "ais", id: "244060000" } })).toMatchObject({
      statusCode: 200,
    });
    expect(app.handleMessage).toHaveBeenCalled();
    void p.stop();
  });
});
