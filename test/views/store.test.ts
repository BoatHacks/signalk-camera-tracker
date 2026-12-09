import { describe, expect, it } from "vitest";
import { ViewError, ViewStore } from "../../src/views/store.js";
import { memoryStore } from "../helpers/fake-manager.js";

const pose = { pan: 123.4, tilt: 12, zoom: 2.5 };

describe("saved views", () => {
  it("keeps a view with its name and pose, per camera", () => {
    const views = new ViewStore(memoryStore(), ["mast", "stern"]);
    views.save("mast", "Anchor roller", pose);
    expect(views.list("mast")).toEqual([{ name: "Anchor roller", ...pose }]);
    expect(views.list("stern")).toEqual([]);
    expect(views.get("mast", "anchor ROLLER")).toMatchObject(pose);
  });

  it("replaces a view saved under the same name", () => {
    const views = new ViewStore(memoryStore(), ["mast"]);
    views.save("mast", "Dock", pose);
    views.save("mast", "dock", { pan: 1, tilt: 2, zoom: 3 });
    expect(views.list("mast")).toEqual([
      { name: "dock", pan: 1, tilt: 2, zoom: 3 },
    ]);
  });

  it("survives a restart", () => {
    const store = memoryStore();
    new ViewStore(store, ["mast"]).save("mast", "Dock", pose);
    expect(new ViewStore(store, ["mast"]).list("mast")).toHaveLength(1);
  });

  it("ignores damaged or foreign stored data", () => {
    for (const bad of [
      "x",
      null,
      { mast: "x" },
      { gone: [{ name: "a", pan: 1, tilt: 1, zoom: 1 }] },
      { mast: [{ name: "a", pan: "1" }, 7] },
    ]) {
      expect(new ViewStore(memoryStore(bad), ["mast"]).list("mast")).toEqual(
        [],
      );
    }
  });

  it("removes a view, and says whether there was one", () => {
    const views = new ViewStore(memoryStore(), ["mast"]);
    views.save("mast", "Dock", pose);
    expect(views.remove("mast", "DOCK")).toBe(true);
    expect(views.remove("mast", "Dock")).toBe(false);
    expect(views.list("mast")).toEqual([]);
  });

  it("refuses names that are empty, too long, or those of the built-in views", () => {
    const views = new ViewStore(memoryStore(), ["mast"]);
    for (const name of ["", "   ", "x".repeat(41), "Ahead", " port "]) {
      expect(() => views.save("mast", name, pose), name).toThrow(ViewError);
    }
    expect(views.list("mast")).toEqual([]);
  });

  it("trims the name and caps how many a camera keeps", () => {
    const views = new ViewStore(memoryStore(), ["mast"]);
    views.save("mast", "  Dock  ", pose);
    expect(views.list("mast")[0]!.name).toBe("Dock");
    for (let i = 1; i < 20; i++) views.save("mast", `v${i}`, pose);
    expect(() => views.save("mast", "one too many", pose)).toThrow(ViewError);
    // A replacement is not one more.
    views.save("mast", "v1", pose);
  });
});
