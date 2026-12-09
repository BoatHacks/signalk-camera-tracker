import { describe, expect, it } from "vitest";
import { encodeAlaw } from "../../src/audio/alaw.js";

/** The standard decoder, to check the encoder against. */
function decode(byte: number): number {
  const a = byte ^ 0x55;
  let t = (a & 0x0f) << 4;
  const segment = (a & 0x70) >> 4;
  if (segment === 0) t += 8;
  else {
    t += 0x108;
    t <<= segment - 1;
  }
  return a & 0x80 ? t : -t;
}

describe("G.711 A-law encoding", () => {
  it("matches the known code words", () => {
    const pcm = Int16Array.from([0, -1, 32767, -32768]);
    expect([...encodeAlaw(pcm)]).toEqual([0xd5, 0x55, 0xaa, 0x2a]);
  });

  it("gives one byte per sample", () => {
    expect(encodeAlaw(new Int16Array(160)).length).toBe(160);
    expect(encodeAlaw(new Int16Array(0)).length).toBe(0);
  });

  it("decodes back to within the codec's resolution", () => {
    for (let v = -32768; v <= 32767; v += 37) {
      const back = decode(encodeAlaw(Int16Array.from([v]))[0]!);
      expect(Math.abs(back - v)).toBeLessThanOrEqual(
        Math.max(16, Math.abs(v) / 16),
      );
    }
  });
});
