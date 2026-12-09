import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  composeSpeech,
  fileFragments,
  FRAGMENTS,
  renderSpeech,
} from "../../src/audio/speech.js";

describe("the shipped fragments", () => {
  const library = fileFragments();

  it("are listed in audio/fragments.json as in the code", () => {
    const json: unknown = JSON.parse(
      readFileSync("audio/fragments.json", "utf8"),
    );
    expect(json).toEqual(FRAGMENTS);
  });

  it("all exist, short and not empty", async () => {
    for (const { id } of FRAGMENTS) {
      const audio = (await library.audio(id))!;
      expect(audio.length, id).toBeGreaterThan(500);
      expect(audio.length, id).toBeLessThan(16_000);
    }
  });

  it("cover every sentence the composer can make", async () => {
    for (const level of ["alert", "warn", "alarm", "emergency"] as const) {
      for (let deg = -180; deg < 180; deg += 15) {
        for (const m of [30, 85, 200, 640, 990, 1200, 5000, 18_520, 300_000]) {
          const ids = composeSpeech({
            level,
            kind: "ais",
            relativeBearing: (deg * Math.PI) / 180,
            rangeMetres: m,
          });
          expect(await renderSpeech(ids, library), ids.join(" ")).toBeDefined();
        }
      }
    }
  });

  it("know nothing of paths", async () => {
    expect(await library.audio("../phrases")).toBeUndefined();
  });
});
