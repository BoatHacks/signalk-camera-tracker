import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The recorded phrases of the loudhailer (docs/plans/m25-loudhailer.md): text
// in audio/phrases.json, G.711 A-law audio in audio/phrases/<id>.alaw, made
// with scripts/generate-audio.sh.

export interface Phrase {
  id: string;
  text: string;
}

export interface PhraseLibrary {
  list(): Phrase[];
  /** The audio of a phrase, or nothing for an id that is not one. */
  audio(id: string): Promise<Buffer | undefined>;
}

/** The audio folder of the package, next to src/ and dist/. */
const AUDIO_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../audio");

export function fileLibrary(dir = AUDIO_DIR): PhraseLibrary {
  const phrases = JSON.parse(
    readFileSync(join(dir, "phrases.json"), "utf8"),
  ) as Phrase[];
  const known = new Set(phrases.map((p) => p.id));
  return {
    list: () => phrases.map((p) => ({ ...p })),
    audio: async (id) => {
      if (!known.has(id)) return undefined;
      return readFile(join(dir, "phrases", `${id}.alaw`)).catch(
        () => undefined,
      );
    },
  };
}
