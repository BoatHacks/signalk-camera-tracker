// G.711 A-law: 16-bit linear samples to 8-bit, the format of the camera's talk
// stream (8000 samples a second).

const SEGMENT_END = [0x1f, 0x3f, 0x7f, 0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff];

function encodeSample(sample: number): number {
  let pcm = sample >> 3;
  let mask = 0xd5;
  if (pcm < 0) {
    mask = 0x55;
    pcm = -pcm - 1;
  }
  const segment = SEGMENT_END.findIndex((end) => pcm <= end);
  if (segment < 0) return 0x7f ^ mask;
  let code = segment << 4;
  code |= segment < 2 ? (pcm >> 1) & 0xf : (pcm >> segment) & 0xf;
  return code ^ mask;
}

export function encodeAlaw(pcm: Int16Array): Buffer {
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = encodeSample(pcm[i]!);
  return out;
}

/** A-law for no sound at all. */
export const ALAW_SILENCE = 0xd5;
