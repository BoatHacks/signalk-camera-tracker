import { describe, expect, it } from "vitest";
import { UnavailableError } from "../../src/tracker/session-manager.js";
import { makeManager, memoryStore, SHIP } from "../helpers/fake-manager.js";

describe("views", () => {
  it("lists the four directions and what has been saved", async () => {
    const { manager, drivers } = makeManager();
    drivers.get("mast")!.current = { pan: 40, tilt: 5, zoom: 2, moving: false };
    await manager.saveView("mast", "Dock");
    const list = await manager.views("mast");
    expect(list.builtIn.map((v) => [v.id, v.reachable])).toEqual([
      ["ahead", true],
      ["starboard", true],
      ["astern", true],
      ["port", true],
    ]);
    expect(list.saved).toEqual([{ name: "Dock" }]);
  });

  it("goes to a built-in view and ends tracking", async () => {
    const { manager, drivers } = makeManager();
    await manager.track("mast", { kind: "ais", id: SHIP });
    await manager.tick("mast");
    expect(manager.session("mast")!.state).not.toBe("idle");
    await manager.goToView("mast", "starboard");
    expect(manager.session("mast")!.state).toBe("idle");
    // 20 degrees down, widest zoom, 90 degrees to starboard of straight ahead.
    expect(drivers.get("mast")!.absolute.at(-1)).toEqual({
      pan: 90,
      tilt: 20,
      zoom: 1,
    });
  });

  it("takes the down angle from the camera's settings", async () => {
    const { manager, drivers } = makeManager({ mast: { viewDownAngle: 35 } });
    await manager.goToView("mast", "ahead");
    expect(drivers.get("mast")!.absolute.at(-1)!.tilt).toBe(35);
  });

  it("refuses a direction the camera cannot turn to", async () => {
    const { manager, drivers } = makeManager();
    drivers.get("mast")!.capsValue.limits.panMax = 200;
    await expect(manager.goToView("mast", "port")).rejects.toThrow(
      UnavailableError,
    );
    expect(drivers.get("mast")!.absolute).toEqual([]);
  });

  it("saves the pose the camera has and goes back to it", async () => {
    const { manager, drivers } = makeManager();
    const driver = drivers.get("mast")!;
    driver.current = { pan: 40, tilt: 5, zoom: 2, moving: false };
    await manager.saveView("mast", "Anchor roller");
    driver.current = { pan: 200, tilt: 0, zoom: 1, moving: false };
    await manager.goToView("mast", "anchor roller");
    expect(driver.absolute.at(-1)).toEqual({ pan: 40, tilt: 5, zoom: 2 });
  });

  it("keeps saved views over a restart, and deletes them", async () => {
    const viewStore = memoryStore();
    const first = makeManager({ viewStore });
    await first.manager.saveView("mast", "Dock");
    const again = makeManager({ viewStore });
    expect((await again.manager.views("mast")).saved).toEqual([
      { name: "Dock" },
    ]);
    expect(await again.manager.removeView("mast", "Dock")).toBe(true);
    expect(await again.manager.removeView("mast", "Dock")).toBe(false);
    expect((await again.manager.views("mast")).saved).toEqual([]);
  });

  it("says when a view does not exist", async () => {
    const { manager } = makeManager();
    await expect(manager.goToView("mast", "nowhere")).rejects.toThrow(
      "no such view",
    );
  });

  it("is a command of the user: it ends hands-off following", async () => {
    const { manager } = makeManager({ mast: { followClosest: true } });
    await manager.goToView("mast", "astern");
    await manager.tick("mast");
    expect(manager.session("mast")!.state).toBe("idle");
  });
});
