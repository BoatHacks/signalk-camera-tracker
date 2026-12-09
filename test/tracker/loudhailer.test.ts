import { describe, expect, it } from "vitest";
import { NOW } from "../helpers/fake-data.js";
import { makeManager } from "../helpers/fake-manager.js";

function setup(over: Parameters<typeof makeManager>[0] = {}) {
  let now = NOW;
  const made = makeManager({
    mast: { loudhailer: true, speakerVolume: 40 },
    now: () => now,
    ...over,
  });
  const driver = () => made.drivers.get("mast")!;
  /** Hold the playing until opened. */
  const hold = () => {
    let open!: () => void;
    driver().speakGate = new Promise<void>((r) => (open = r));
    return () => {
      open();
      return new Promise((r) => setTimeout(r, 5));
    };
  };
  return { ...made, driver, hold, later: (ms: number) => (now += ms) };
}

describe("loudhailer", () => {
  it("lists the phrases, and whether this camera may speak", async () => {
    const t = setup();
    expect(await t.manager.loudhailer("mast")).toEqual({
      enabled: true,
      phrases: [
        { id: "first", text: "First phrase." },
        { id: "second", text: "Second phrase." },
      ],
    });
    expect((await t.manager.loudhailer("stern")).enabled).toBe(false);
    expect((await t.manager.loudhailer("stern")).phrases).toHaveLength(2);
  });

  it("is off where the camera has no speaker", async () => {
    const t = setup({ speakerModel: false });
    expect((await t.manager.loudhailer("mast")).enabled).toBe(false);
    await expect(t.manager.speak("mast", "first")).rejects.toThrow(
      /no speaker/,
    );
  });

  it("plays a phrase at the volume set for the camera", async () => {
    const t = setup();
    await t.manager.speak("mast", "second");
    await new Promise((r) => setTimeout(r, 5));
    expect(t.driver().spoken).toEqual([{ bytes: 2000, volume: 40 }]);
  });

  it("is refused where the camera has not been allowed to", async () => {
    const t = setup({ mast: {} });
    await expect(t.manager.speak("mast", "first")).rejects.toThrow(/off/);
    expect(t.driver().spoken).toEqual([]);
  });

  it("knows only its own phrases", async () => {
    const t = setup();
    await expect(t.manager.speak("mast", "nope")).rejects.toThrow(/phrase/);
    await expect(t.manager.speak("nope", "first")).rejects.toThrow();
  });

  it("says what is playing, until it has finished", async () => {
    const t = setup();
    const release = t.hold();
    await t.manager.speak("mast", "first");
    expect((await t.manager.loudhailer("mast")).speaking).toBe("first");
    await release();
    expect((await t.manager.loudhailer("mast")).speaking).toBeUndefined();
  });

  it("plays one phrase at a time per camera", async () => {
    const t = setup();
    const release = t.hold();
    await t.manager.speak("mast", "first");
    await expect(t.manager.speak("mast", "second")).rejects.toThrow(/already/);
    await release();
  });

  it("keeps a short pause between phrases", async () => {
    const t = setup();
    await t.manager.speak("mast", "first");
    await new Promise((r) => setTimeout(r, 5));
    await expect(t.manager.speak("mast", "first")).rejects.toThrow(/wait/);
    t.later(1500);
    await t.manager.speak("mast", "first");
    await new Promise((r) => setTimeout(r, 5));
    expect(t.driver().spoken).toHaveLength(2);
  });

  it("stops on request", async () => {
    const t = setup();
    t.hold();
    await t.manager.speak("mast", "first");
    await t.manager.stopSpeaking("mast");
    await new Promise((r) => setTimeout(r, 5));
    expect((await t.manager.loudhailer("mast")).speaking).toBeUndefined();
  });

  it("tells of a camera that fails to play", async () => {
    const problems: string[] = [];
    const t = setup({ onProblem: (_id, m) => problems.push(m) });
    t.driver().speak = () => Promise.reject(new Error("no talk stream"));
    await t.manager.speak("mast", "first");
    await new Promise((r) => setTimeout(r, 5));
    expect((await t.manager.loudhailer("mast")).speaking).toBeUndefined();
    expect(problems.join(" ")).toMatch(/speak|talk|stream/);
  });
});
