import { afterEach, describe, expect, it, vi } from "vitest";
import { makeManager, SHIP } from "../helpers/fake-manager.js";

const ship = { kind: "ais", id: SHIP } as const;

function setup() {
  const made = makeManager();
  const driver = made.drivers.get("mast")!;
  return { ...made, driver };
}

describe("zoom by hand", () => {
  it("zooms an idle camera where it points", async () => {
    const { manager, driver } = setup();
    driver.current = { pan: 20, tilt: 5, zoom: 1, moving: false };
    await manager.setZoom("mast", 0.5);
    expect(driver.absolute).toEqual([{ pan: 20, tilt: 5, zoom: 2.475 }]);
    expect(manager.session("mast")!.fixedZoom).toBe(0.5);
    expect(await manager.zoomInfo("mast")).toEqual({
      zoom: 2.475,
      min: 1,
      max: 3.95,
    });
  });

  it("changes the zoom while tracking, then returns to automatic", async () => {
    const { manager, driver } = setup();
    await manager.track("mast", ship);
    await manager.tick("mast");
    const automatic = driver.absolute.at(-1)!.zoom!;
    await manager.setZoom("mast", 0);
    await manager.tick("mast");
    expect(driver.absolute.at(-1)!.zoom).toBe(1);
    expect(manager.session("mast")!.state).not.toBe("idle");
    await manager.setZoom("mast", undefined);
    await manager.tick("mast");
    expect(driver.absolute.at(-1)!.zoom).toBe(automatic);
    expect(manager.session("mast")).not.toHaveProperty("fixedZoom");
  });
});

describe("recalibrate", () => {
  afterEach(() => vi.useRealTimers());

  it("leaves the camera alone until it is done, then carries on", async () => {
    vi.useFakeTimers();
    const { manager, driver } = setup();
    await manager.track("mast", ship);
    await manager.tick("mast");
    const moves = driver.absolute.length;

    const started = manager.recalibrate("mast");
    await vi.advanceTimersByTimeAsync(3000);
    await started;
    expect(manager.session("mast")!.recalibrating).toBe(true);
    await manager.tick("mast");
    expect(driver.absolute).toHaveLength(moves);
    await expect(manager.jog("mast", { pan: 1, tilt: 0 })).rejects.toThrow(
      "recalibrating",
    );
    await expect(manager.setZoom("mast", 1)).rejects.toThrow("recalibrating");

    driver.finishRestart();
    await vi.advanceTimersByTimeAsync(0);
    expect(manager.session("mast")).not.toHaveProperty("recalibrating");
    await manager.tick("mast");
    expect(driver.absolute.length).toBe(moves + 1);
  });
});
