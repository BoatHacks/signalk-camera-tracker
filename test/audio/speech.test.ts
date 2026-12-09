import { describe, expect, it } from "vitest";
import {
  composeSpeech,
  renderSpeech,
  spokenNumber,
  type FragmentLibrary,
} from "../../src/audio/speech.js";

describe("spoken numbers", () => {
  it.each([
    [0, ["zero"]],
    [7, ["seven"]],
    [13, ["thirteen"]],
    [40, ["forty"]],
    [90, ["ninety"]],
    [100, ["one", "hundred"]],
    [350, ["three", "hundred", "fifty"]],
    [215, ["two", "hundred", "fifteen"]],
    [990, ["nine", "hundred", "ninety"]],
  ])("%i", (n, words) => {
    expect(spokenNumber(n)).toEqual(words);
  });

  it("leaves out the ones after a tens word that has none", () => {
    expect(spokenNumber(60)).toEqual(["sixty"]);
  });

  it("says a number between twenty and ninety-nine in two words", () => {
    expect(spokenNumber(42)).toEqual(["forty", "two"]);
  });
});

describe("composing a warning", () => {
  const ahead = { rangeMetres: 300 };

  it("says the level, what it is, where and how far", () => {
    expect(
      composeSpeech({
        level: "alarm",
        kind: "ais",
        relativeBearing: 0,
        rangeMetres: 300,
      }),
    ).toEqual([
      "collision-alarm",
      "vessel",
      "ahead",
      "three",
      "hundred",
      "metres",
    ]);
  });

  it("names the levels", () => {
    const first = (level: "alert" | "warn" | "alarm") =>
      composeSpeech({ level, kind: "ais", ...ahead })[0];
    expect(first("alert")).toBe("attention");
    expect(first("warn")).toBe("collision-warning");
    expect(first("alarm")).toBe("collision-alarm");
  });

  it("calls a radar target a target", () => {
    expect(composeSpeech({ level: "warn", kind: "fused", ...ahead })[1]).toBe(
      "target",
    );
  });

  it.each([
    [0, "ahead"],
    [20, "ahead"],
    [45, "starboard-bow"],
    [90, "starboard-beam"],
    [135, "starboard-quarter"],
    [180, "astern"],
    [-135, "port-quarter"],
    [-90, "port-beam"],
    [-45, "port-bow"],
    [-170, "astern"],
    [350, "ahead"],
    [-20, "ahead"],
  ])("puts %i degrees relative to the bow %s", (deg, word) => {
    const ids = composeSpeech({
      level: "alarm",
      kind: "ais",
      relativeBearing: (deg * Math.PI) / 180,
      rangeMetres: 300,
    });
    expect(ids[2]).toBe(word);
  });

  it("rounds a distance: 10 m under 200, 50 m up to a kilometre", () => {
    const range = (m: number) =>
      composeSpeech({
        level: "alarm",
        kind: "ais",
        relativeBearing: 0,
        rangeMetres: m,
      }).slice(3);
    expect(range(84)).toEqual(["eighty", "metres"]);
    expect(range(137)).toEqual(["one", "hundred", "forty", "metres"]);
    expect(range(512)).toEqual(["five", "hundred", "metres"]);
    expect(range(530)).toEqual(["five", "hundred", "fifty", "metres"]);
    expect(range(960)).toEqual(["nine", "hundred", "fifty", "metres"]);
    // 990 m would round to a kilometre, which is said in nautical miles.
    expect(range(990)).toEqual(["zero", "point", "five", "nautical-miles"]);
  });

  it("changes to nautical miles from 1000 m, to a tenth", () => {
    const range = (m: number) =>
      composeSpeech({
        level: "alarm",
        kind: "ais",
        relativeBearing: 0,
        rangeMetres: m,
      }).slice(3);
    expect(range(2778)).toEqual(["one", "point", "five", "nautical-miles"]);
    expect(range(1852)).toEqual(["one", "nautical-mile"]);
    expect(range(1000)).toEqual(["zero", "point", "five", "nautical-miles"]);
    expect(range(37_040)).toEqual(["twenty", "nautical-miles"]);
  });

  it("gives the level and the kind alone when the place is not known", () => {
    expect(composeSpeech({ level: "alarm", kind: "ais" })).toEqual([
      "collision-alarm",
      "vessel",
    ]);
  });
});

describe("rendering", () => {
  const library = (known: string[]): FragmentLibrary => ({
    audio: (id) =>
      Promise.resolve(
        known.includes(id)
          ? Buffer.alloc(100, known.indexOf(id) + 1)
          : undefined,
      ),
  });

  it("joins the fragments with a short silence", async () => {
    const audio = (await renderSpeech(["a", "b"], library(["a", "b"])))!;
    expect(audio.length).toBe(100 + 320 + 100);
    expect(audio[0]).toBe(1);
    expect(audio[100]).toBe(0xd5);
    expect(audio[audio.length - 1]).toBe(2);
  });

  it("is nothing if a fragment is missing", async () => {
    expect(await renderSpeech(["a", "x"], library(["a"]))).toBeUndefined();
  });
});
