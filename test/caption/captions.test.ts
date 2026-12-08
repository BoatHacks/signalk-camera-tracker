import { describe, expect, it } from "vitest";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, memoryStore, SHIP } from "../helpers/fake-manager.js";

const ship = { kind: "ais", id: SHIP } as const;
const settle = () => new Promise((resolve) => setImmediate(resolve));

function setup(over: Parameters<typeof makeManager>[0] = {}) {
  let now = NOW;
  const made = makeManager({
    mast: { caption: true },
    now: () => now,
    ...over,
  });
  const driver = made.drivers.get("mast")!;
  /** Let time pass, then give the manager its turn. */
  const after = async (seconds: number) => {
    now += seconds * 1000;
    made.renew(now);
    await made.manager.poll();
    await settle();
  };
  const follow = async () => {
    await made.manager.track("mast", ship);
    await made.manager.tick("mast");
    await after(2);
  };
  return { ...made, driver, after, follow };
}

describe("caption on the picture", () => {
  it("is written while tracking, once, and cleared on stop", async () => {
    const t = setup();
    await t.follow();
    await t.after(2);
    const state = `${t.manager.session("mast")!.state.toUpperCase()}, NO ROLL/PITCH`;
    expect(t.manager.session("mast")!.captioned).toBe(true);
    expect(t.driver.captions).toEqual([
      { lines: [state, "Sea Wolf", "MMSI 244060000"], small: true },
    ]);
    await t.manager.stop("mast");
    await t.after(0);
    expect(t.driver.captions.at(-1)).toBeUndefined();
    expect(t.driver.captions).toHaveLength(2);
    expect(t.manager.session("mast")).not.toHaveProperty("captioned");
  });

  it("is off unless switched on for the camera", async () => {
    const t = setup({ mast: {} });
    await t.follow();
    expect(t.driver.captions).toEqual([]);
  });

  it("describes a collision alert", async () => {
    const t = setup({ mast: { caption: true, trackAlerts: true } });
    t.raise(SHIP, "alarm", { tcpa: 200 });
    await t.after(0);
    await t.manager.tick("mast");
    await t.after(2);
    const caption = t.driver.captions.at(-1)!;
    expect(caption.small).toBe(false);
    expect(caption.lines[0]).toMatch(/^COLLISION ALERT {2}/);
    expect(caption.lines[1]).toBe("Sea Wolf");
    expect(caption.lines.at(-1)).toBe("TCPA 3:20");
  });

  it("remembers what to restore until the caption is gone", async () => {
    const captionStore = memoryStore();
    const t = setup({ captionStore });
    await t.follow();
    expect(captionStore.saved).toEqual({ mast: { before: "mast" } });
    await t.manager.stop("mast");
    await t.after(0);
    expect(captionStore.saved).toEqual({});
  });

  it("clears a caption left over from before a restart", async () => {
    const captionStore = memoryStore({ mast: { before: "old" } });
    const t = setup({ captionStore, mast: {} });
    await t.manager.startWatching();
    await settle();
    expect(t.driver.captions).toEqual([undefined]);
    expect(t.driver.memos).toEqual([{ before: "old" }]);
    expect(captionStore.saved).toEqual({});
  });

  it("clears the caption when the plugin stops", async () => {
    const t = setup();
    await t.follow();
    t.manager.dispose();
    await settle();
    expect(t.driver.captions.at(-1)).toBeUndefined();
    expect(t.driver.captions).toHaveLength(2);
  });

  it("reports a camera that refuses it, once, and keeps trying", async () => {
    const problems: string[] = [];
    const t = setup({ onProblem: (_id, message) => problems.push(message) });
    t.driver.captionError = new Error("no overlay");
    await t.follow();
    await t.after(2);
    expect(problems).toEqual(["caption: no overlay"]);
    t.driver.captionError = undefined;
    await t.after(2);
    expect(t.driver.captions).toHaveLength(1);
  });
});
