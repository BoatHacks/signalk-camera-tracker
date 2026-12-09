import { describe, expect, it } from "vitest";
import type { FragmentLibrary } from "../../src/audio/speech.js";
import { NOW } from "../helpers/fake-data.js";
import { makeManager, OTHER } from "../helpers/fake-manager.js";

function setup(over: Parameters<typeof makeManager>[0] = {}) {
  let now = NOW;
  const requested: string[] = [];
  const fragments: FragmentLibrary = {
    audio: (id) => {
      requested.push(id);
      return Promise.resolve(Buffer.alloc(100));
    },
  };
  const made = makeManager({
    mast: { trackAlerts: true, spokenWarnings: true, speakerVolume: 40 },
    now: () => now,
    fragments,
    ...over,
  });
  const driver = () => made.drivers.get("mast")!;
  const step = async (seconds = 1) => {
    now += seconds * 1000;
    made.renew(now);
    await made.manager.poll();
    await new Promise((r) => setTimeout(r, 5));
  };
  /** What was said, as fragment ids, one announcement after the other. */
  const said = () => requested.slice();
  return {
    ...made,
    driver,
    step,
    said,
    requested,
    later: (s: number) => (now += s * 1000),
  };
}

describe("spoken warnings", () => {
  it("say what and where, once for an alert", async () => {
    const t = setup();
    t.place(OTHER, 500);
    t.raise(OTHER);
    await t.step();
    expect(t.said()).toEqual([
      "collision-alarm",
      "vessel",
      "starboard-beam",
      "five",
      "hundred",
      "metres",
    ]);
    expect(t.driver().spoken).toHaveLength(1);
    expect(t.driver().spoken[0]!.volume).toBe(40);
    await t.step(10);
    await t.step(10);
    expect(t.driver().spoken).toHaveLength(1);
  });

  it("speak again when the alert gets more serious, not less", async () => {
    const t = setup({ settings: { alertLevel: "alert" } });
    t.place(OTHER, 500);
    t.raise(OTHER, "warn");
    await t.step();
    t.raise(OTHER, "alarm");
    await t.step(60);
    expect(t.driver().spoken).toHaveLength(2);
    t.raise(OTHER, "warn");
    await t.step(60);
    expect(t.driver().spoken).toHaveLength(2);
  });

  it("are off unless switched on for the camera", async () => {
    const t = setup({ mast: { trackAlerts: true } });
    t.place(OTHER, 500);
    t.raise(OTHER);
    await t.step();
    expect(t.driver().spoken).toEqual([]);
  });

  it("are off where the camera has no speaker", async () => {
    const t = setup({ speakerModel: false });
    t.place(OTHER, 500);
    t.raise(OTHER);
    await t.step();
    expect(t.driver().spoken).toEqual([]);
  });

  it("stop when the alert is acknowledged, and stay quiet", async () => {
    const t = setup();
    t.place(OTHER, 500);
    t.driver().speakGate = new Promise(() => undefined);
    t.raise(OTHER);
    await t.step();
    expect((await t.manager.loudhailer("mast")).speaking).toBeDefined();
    t.raise(OTHER, "alarm", { acknowledged: true });
    await t.step();
    expect((await t.manager.loudhailer("mast")).speaking).toBeUndefined();
    expect(t.driver().spoken).toHaveLength(1);
  });

  it("give way to the siren", async () => {
    const t = setup({
      mast: {
        trackAlerts: true,
        spokenWarnings: true,
        siren: true,
      },
    });
    t.place(OTHER, 500);
    t.raise(OTHER);
    await t.step();
    expect(t.driver().commands).toContain("siren:on");
    expect(t.driver().spoken).toEqual([]);
  });

  it("keep to the quiet hours", async () => {
    const hour = new Date(NOW).getHours();
    const t = setup({
      settings: {
        speechQuietFromHour: hour,
        speechQuietToHour: (hour + 2) % 24,
      },
    });
    t.place(OTHER, 500);
    t.raise(OTHER);
    await t.step();
    expect(t.driver().spoken).toEqual([]);
    t.later(4 * 3600);
    t.raise(OTHER, "alert");
    await t.step();
    expect(t.driver().spoken).toEqual([]);
  });

  it("cut a loudhailer phrase short", async () => {
    const t = setup({
      mast: { trackAlerts: true, spokenWarnings: true, loudhailer: true },
    });
    t.place(OTHER, 500);
    t.driver().speakGate = new Promise(() => undefined);
    await t.manager.speak("mast", "first");
    t.raise(OTHER);
    await t.step();
    expect(t.driver().spoken).toHaveLength(2);
    expect(t.driver().spoken[0]!.bytes).toBe(1000);
  });

  it("say only the level when the vessel's place is not known", async () => {
    const t = setup();
    t.raise("urn:mrn:imo:mmsi:999999999");
    await t.step();
    expect(t.said()).toEqual(["collision-alarm", "vessel"]);
  });
});
