import { describe, expect, it } from "vitest";
import { fileLibrary } from "../../src/audio/phrases.js";

describe("the shipped phrases", () => {
  const library = fileLibrary();

  it("are the agreed ten, each with a text and an id", () => {
    const list = library.list();
    expect(list).toHaveLength(10);
    expect(new Set(list.map((p) => p.id)).size).toBe(10);
    for (const phrase of list) {
      expect(phrase.id).toMatch(/^[a-z-]+$/);
      expect(phrase.text.length).toBeGreaterThan(5);
    }
    expect(list.map((p) => p.text)).toContain(
      "WARNING. You are running into danger. Risk of collision.",
    );
  });

  it("have audio of a sensible length: 8000 bytes a second, up to 6 s", async () => {
    for (const { id } of library.list()) {
      const audio = (await library.audio(id))!;
      expect(audio.length, id).toBeGreaterThan(8000);
      expect(audio.length, id).toBeLessThanOrEqual(48_000);
    }
  });

  it("know nothing of other ids, nor of paths", async () => {
    expect(await library.audio("nope")).toBeUndefined();
    expect(await library.audio("../phrases")).toBeUndefined();
    expect(await library.audio("")).toBeUndefined();
  });
});
