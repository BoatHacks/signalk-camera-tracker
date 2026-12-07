import { describe, expect, it } from "vitest";
import { makeManager, memoryStore, SHIP } from "../helpers/fake-manager.js";

const ref = { kind: "ais" as const, id: SHIP };

describe("SessionManager", () => {
  it("lists cameras without their credentials", () => {
    const { manager } = makeManager();
    const list = manager.cameras();
    expect(list.map((c) => c.id)).toEqual(["mast", "stern"]);
    expect(list[0]).toMatchObject({
      hasPassword: true,
      session: { state: "idle" },
    });
    expect(JSON.stringify(list)).not.toMatch(/hunter2|admin|10\.0\.0\.9/);
  });

  it("tracks per camera, independently", async () => {
    const { manager, drivers, published } = makeManager();
    await manager.track("mast", ref);
    await manager.tick("mast");
    expect(drivers.get("mast")!.absolute).toHaveLength(1);
    expect(drivers.get("stern")!.absolute).toHaveLength(0);
    expect(manager.session("stern")?.state).toBe("idle");
    expect(published.some((s) => s.cameraId === "mast")).toBe(true);
  });

  it("applies a manual zoom as a fraction of the camera's range", async () => {
    const { manager, drivers } = makeManager();
    await manager.track("mast", ref, 1);
    await manager.tick("mast");
    expect(drivers.get("mast")!.absolute[0]!.zoom).toBeCloseTo(3.95, 2);
  });

  it("stops, homes and lists candidates", async () => {
    const { manager, drivers } = makeManager();
    await manager.track("mast", ref);
    await manager.stop("mast");
    expect(manager.session("mast")?.state).toBe("idle");
    await manager.home("mast");
    expect(drivers.get("mast")!.commands).toContain("preset:3");
    expect(manager.candidates().map((c) => c.id)).toEqual([SHIP]);
  });

  it("knows which cameras exist", async () => {
    const { manager } = makeManager();
    expect(manager.has("mast")).toBe(true);
    expect(manager.has("nope")).toBe(false);
    await expect(manager.track("nope", ref)).rejects.toThrow(/camera/);
  });

  it("stops and closes every camera on dispose and reports them idle", async () => {
    const { manager, drivers, published } = makeManager();
    await manager.track("mast", ref);
    manager.dispose();
    for (const d of drivers.values()) expect(d.commands).toContain("close");
    expect(drivers.get("mast")!.commands).toContain("stop");
    expect(published.at(-1)?.state).toBe("idle");
  });

  it("resumes tracking after a restart only when enabled", async () => {
    const store = memoryStore();
    const first = makeManager({ resumeTracking: true, store });
    await first.manager.track("mast", ref);
    first.manager.dispose();
    const second = makeManager({ resumeTracking: true, store });
    await second.manager.resume();
    expect(second.manager.session("mast")?.state).toBe("acquiring");

    const off = makeManager({ resumeTracking: false, store });
    await off.manager.resume();
    expect(off.manager.session("mast")?.state).toBe("idle");
  });

  it("forgets a session the user stopped, and ignores a damaged store", async () => {
    const store = memoryStore();
    const first = makeManager({ resumeTracking: true, store });
    await first.manager.track("mast", ref);
    await first.manager.stop("mast");
    const second = makeManager({ resumeTracking: true, store });
    await second.manager.resume();
    expect(second.manager.session("mast")?.state).toBe("idle");

    const damaged = makeManager({
      resumeTracking: true,
      store: memoryStore({ mast: { target: "junk" }, ghost: 1 }),
    });
    await expect(damaged.manager.resume()).resolves.toBeUndefined();
    expect(damaged.manager.session("mast")?.state).toBe("idle");
  });
});
