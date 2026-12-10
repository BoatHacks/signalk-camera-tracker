import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALAW_SILENCE } from "./alaw.js";

// Spoken warnings (docs/plans/m24-spoken-warnings.md): a sentence put together
// from short recorded fragments in audio/fragments/ (made with
// scripts/generate-audio.sh), such as "collision alarm, vessel, starboard beam,
// five hundred metres".

export interface FragmentLibrary {
  audio(id: string): Promise<Buffer | undefined>;
}

const AUDIO_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../audio");

export function fileFragments(dir = AUDIO_DIR): FragmentLibrary {
  const cache = new Map<string, Buffer>();
  return {
    audio: async (id) => {
      if (!/^[a-z-]+$/.test(id)) return undefined;
      const known = cache.get(id);
      if (known) return known;
      const audio = await readFile(join(dir, "fragments", `${id}.alaw`)).catch(
        () => undefined,
      );
      if (audio) cache.set(id, audio);
      return audio;
    },
  };
}

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];
const DIRECTIONS = [
  "ahead",
  "starboard-bow",
  "starboard-beam",
  "starboard-quarter",
  "astern",
  "port-quarter",
  "port-beam",
  "port-bow",
];
const LEVELS = {
  alert: "attention",
  warn: "collision-warning",
  alarm: "collision-alarm",
  emergency: "collision-alarm",
} as const;

/** Every fragment the composer can ask for, for the generator and the tests. */
export const FRAGMENTS: { id: string; text: string }[] = [
  { id: "attention", text: "Attention" },
  { id: "collision-warning", text: "Collision warning" },
  { id: "collision-alarm", text: "Collision alarm" },
  { id: "man-overboard", text: "Man overboard" },
  { id: "vessel", text: "vessel" },
  { id: "target", text: "target" },
  ...DIRECTIONS.map((id) => ({ id, text: id.replace("-", " ") })),
  ...ONES.map((id) => ({ id, text: id })),
  ...TENS.filter(Boolean).map((id) => ({ id, text: id })),
  { id: "hundred", text: "hundred" },
  { id: "point", text: "point" },
  { id: "metres", text: "metres" },
  { id: "nautical-miles", text: "nautical miles" },
  { id: "nautical-mile", text: "nautical mile" },
];

/** A whole number from 0 to 999 as the words to say. */
export function spokenNumber(n: number): string[] {
  const words: string[] = [];
  let rest = Math.round(n);
  if (rest >= 100) {
    words.push(ONES[Math.floor(rest / 100)]!, "hundred");
    rest %= 100;
    if (rest === 0) return words;
  }
  if (rest < 20) {
    if (rest > 0 || words.length === 0) words.push(ONES[rest]!);
  } else {
    words.push(TENS[Math.floor(rest / 10)]!);
    if (rest % 10) words.push(ONES[rest % 10]!);
  }
  return words;
}

function distance(metres: number): string[] {
  const step = metres < 200 ? 10 : 50;
  const rounded = Math.round(metres / step) * step;
  if (rounded < 1000) return [...spokenNumber(rounded), "metres"];
  const miles = metres / 1852;
  if (miles >= 10) {
    return [...spokenNumber(Math.min(999, miles)), "nautical-miles"];
  }
  const tenths = Math.round(miles * 10);
  const whole = Math.floor(tenths / 10);
  const tenth = tenths % 10;
  if (tenth === 0) {
    return [
      ...spokenNumber(whole),
      whole === 1 ? "nautical-mile" : "nautical-miles",
    ];
  }
  return [...spokenNumber(whole), "point", ONES[tenth]!, "nautical-miles"];
}

/** What to say for a man overboard: where, and how far. */
export function composeMob(place: {
  relativeBearing?: number;
  rangeMetres?: number;
}): string[] {
  return ["man-overboard", ...where(place)];
}

export interface SpeechInput {
  level: keyof typeof LEVELS;
  kind: string;
  /** Radians clockwise from the bow. */
  relativeBearing?: number;
  rangeMetres?: number;
}

/** The fragments to say for a warning, in order. */
export function composeSpeech(input: SpeechInput): string[] {
  return [
    LEVELS[input.level],
    input.kind === "fused" ? "target" : "vessel",
    ...where(input),
  ];
}

/** The sector relative to the bow and the distance, as far as they are known. */
function where(place: {
  relativeBearing?: number;
  rangeMetres?: number;
}): string[] {
  const ids: string[] = [];
  if (place.relativeBearing !== undefined) {
    const turns = place.relativeBearing / (2 * Math.PI);
    const sector = Math.round((((turns % 1) + 1) % 1) * 8) % 8;
    ids.push(DIRECTIONS[sector]!);
  }
  if (place.rangeMetres !== undefined) ids.push(...distance(place.rangeMetres));
  return ids;
}

/** Fragments joined with a short silence between; nothing if one is missing. */
export async function renderSpeech(
  ids: string[],
  library: FragmentLibrary,
): Promise<Buffer | undefined> {
  const gap = Buffer.alloc(320, ALAW_SILENCE);
  const parts: Buffer[] = [];
  for (const id of ids) {
    const audio = await library.audio(id);
    if (!audio) return undefined;
    if (parts.length) parts.push(gap);
    parts.push(audio);
  }
  return Buffer.concat(parts);
}

/** Whether an hour of the day falls in the quiet hours; equal ends mean none. */
export function inQuietHours(hour: number, from: number, to: number): boolean {
  if (from === to) return false;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}
