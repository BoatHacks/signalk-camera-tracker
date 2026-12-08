// A tiny JPEG with a size marker, and an EXIF reader written apart from the
// plugin's writer.

export function tinyJpeg(width = 2560, height = 1440): Buffer {
  const sof = Buffer.from([0xff, 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    sof,
    Buffer.from([0xff, 0xd9]),
  ]);
}

const SIZES: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  7: 1,
};
type Tags = Record<number, string | number | number[] | Buffer>;

export function parseExif(jpeg: Buffer): {
  main: Tags;
  exif: Tags;
  gps: Tags;
} {
  const start = jpeg.indexOf("Exif\0\0", 0, "latin1");
  if (start < 0) throw new Error("no EXIF");
  const t = jpeg.subarray(start + 6);
  if (t.toString("latin1", 0, 2) !== "MM") throw new Error("byte order");
  const ifd = (at: number): Tags => {
    const out: Tags = {};
    for (let i = 0; i < t.readUInt16BE(at); i++) {
      const e = at + 2 + i * 12;
      const tag = t.readUInt16BE(e);
      const type = t.readUInt16BE(e + 2);
      const count = t.readUInt32BE(e + 4);
      const length = count * SIZES[type]!;
      const from = length <= 4 ? e + 8 : t.readUInt32BE(e + 8);
      const raw = t.subarray(from, from + length);
      if (type === 2) out[tag] = raw.toString("utf8").replace(/\0$/, "");
      else if (type === 7 || type === 1) out[tag] = Buffer.from(raw);
      else {
        const values = Array.from({ length: count }, (_, n) =>
          type === 3
            ? raw.readUInt16BE(n * 2)
            : type === 4
              ? raw.readUInt32BE(n * 4)
              : raw.readUInt32BE(n * 8) / raw.readUInt32BE(n * 8 + 4),
        );
        out[tag] = count === 1 ? values[0]! : values;
      }
    }
    return out;
  };
  const main = ifd(t.readUInt32BE(4));
  return {
    main,
    exif: main[0x8769] ? ifd(main[0x8769] as number) : {},
    gps: main[0x8825] ? ifd(main[0x8825] as number) : {},
  };
}
