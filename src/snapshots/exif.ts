// Writes (and reads back) the EXIF block of a JPEG. The reference camera's
// pictures carry none. A value that is not known is left out.

import type { Lens } from "../camera/driver.js";

export interface ExifData {
  takenAt: Date;
  /** Ship's time against UTC, minutes. */
  offsetMinutes: number;
  software: string;
  /** Free text, kept in UserComment. */
  comment: string;
  description?: string | undefined;
  make?: string | undefined;
  model?: string | undefined;
  focalMm?: number | undefined;
  focal35?: number | undefined;
  lens?: (Lens & { make?: string | undefined; model: string }) | undefined;
  /** Own position, degrees. */
  position?: { lat: number; lon: number } | undefined;
  /** Camera height above the water, metres. */
  altitude?: number | undefined;
  /** Over ground, m/s. */
  speed?: number | undefined;
  courseDeg?: number | undefined;
  /** True bearing the camera looks along. */
  directionDeg?: number | undefined;
  target?:
    | {
        lat: number;
        lon: number;
        bearingDeg?: number | undefined;
        distanceM?: number | undefined;
      }
    | undefined;
}

const BYTE = 1;
const ASCII = 2;
const SHORT = 3;
const LONG = 4;
const RATIONAL = 5;
const UNDEFINED = 7;

interface Entry {
  tag: number;
  type: number;
  count: number;
  value: Buffer;
}

const text = (tag: number, value: string): Entry => {
  const buffer = Buffer.from(`${value}\0`, "utf8");
  return { tag, type: ASCII, count: buffer.length, value: buffer };
};
const bytes = (tag: number, type: number, value: Buffer): Entry => ({
  tag,
  type,
  count: value.length,
  value,
});
const short = (tag: number, n: number): Entry => {
  const value = Buffer.alloc(2);
  value.writeUInt16BE(Math.min(0xffff, Math.round(n)));
  return { tag, type: SHORT, count: 1, value };
};
const long = (tag: number, n: number): Entry => {
  const value = Buffer.alloc(4);
  value.writeUInt32BE(Math.round(n));
  return { tag, type: LONG, count: 1, value };
};
const rational = (tag: number, ...numbers: number[]): Entry => {
  const value = Buffer.alloc(numbers.length * 8);
  numbers.forEach((n, i) => {
    const scale = Number.isInteger(n) ? 1 : 10_000;
    value.writeUInt32BE(Math.round(Math.abs(n) * scale), i * 8);
    value.writeUInt32BE(scale, i * 8 + 4);
  });
  return { tag, type: RATIONAL, count: numbers.length, value };
};

/** Degrees as degrees, minutes, seconds. */
const angle = (tag: number, degrees: number): Entry => {
  const total = Math.round(Math.abs(degrees) * 3600 * 10_000) / 10_000;
  const d = Math.floor(total / 3600);
  const m = Math.floor((total - d * 3600) / 60);
  return rational(tag, d, m, total - d * 3600 - m * 60);
};

const known = <T>(
  value: T | undefined,
  entry: (v: T) => Entry | Entry[],
): Entry[] => (value === undefined ? [] : [entry(value)].flat());

/** One directory; values longer than four bytes follow it. */
function directory(entries: Entry[], offset: number): Buffer {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  const table = Buffer.alloc(2 + sorted.length * 12 + 4);
  table.writeUInt16BE(sorted.length);
  const extra: Buffer[] = [];
  let next = offset + table.length;
  sorted.forEach((e, i) => {
    const at = 2 + i * 12;
    table.writeUInt16BE(e.tag, at);
    table.writeUInt16BE(e.type, at + 2);
    table.writeUInt32BE(e.count, at + 4);
    if (e.value.length <= 4) {
      e.value.copy(table, at + 8);
    } else {
      table.writeUInt32BE(next, at + 8);
      const padded =
        e.value.length % 2
          ? Buffer.concat([e.value, Buffer.alloc(1)])
          : e.value;
      extra.push(padded);
      next += padded.length;
    }
  });
  return Buffer.concat([table, ...extra]);
}

const two = (n: number) => String(n).padStart(2, "0");
const date = (d: Date) =>
  `${d.getUTCFullYear()}:${two(d.getUTCMonth() + 1)}:${two(d.getUTCDate())}`;

/** JSON with non-ASCII characters escaped reads the same everywhere. */
const ascii = (s: string) =>
  s.replace(
    /[\u0080-￿]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

interface Segment {
  marker: number;
  start: number;
  end: number;
}

/** The header segments of a JPEG, up to the picture data. */
function segments(jpeg: Buffer): Segment[] {
  if (jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8)
    throw new Error("the camera's picture is not a JPEG");
  const out: Segment[] = [];
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const marker = jpeg[at + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const end = at + 2 + jpeg.readUInt16BE(at + 2);
    out.push({ marker, start: at, end });
    at = end;
  }
  return out;
}

const isExif = (jpeg: Buffer, s: Segment) =>
  s.marker === 0xe1 &&
  jpeg.toString("latin1", s.start + 4, s.start + 10) === "Exif\0\0";

function pixels(jpeg: Buffer, all: Segment[]): Entry[] {
  const frame = all.find((s) => s.marker >= 0xc0 && s.marker <= 0xc2);
  return frame
    ? [
        long(0xa002, jpeg.readUInt16BE(frame.start + 7)),
        long(0xa003, jpeg.readUInt16BE(frame.start + 5)),
      ]
    : [];
}

function tiff(data: ExifData, size: Entry[]): Buffer {
  const local = new Date(data.takenAt.getTime() + data.offsetMinutes * 60_000);
  const when = `${date(local)} ${local.toISOString().slice(11, 19)}`;
  const away = Math.abs(data.offsetMinutes);
  const offset = `${data.offsetMinutes < 0 ? "-" : "+"}${two(Math.floor(away / 60))}:${two(away % 60)}`;
  const millis = String(local.getUTCMilliseconds()).padStart(3, "0");
  const utc = data.takenAt;

  const exif: Entry[] = [
    bytes(0x9000, UNDEFINED, Buffer.from("0232")),
    text(0x9003, when),
    text(0x9004, when),
    text(0x9010, offset),
    text(0x9011, offset),
    text(0x9012, offset),
    text(0x9291, millis),
    text(0x9292, millis),
    bytes(
      0x9286,
      UNDEFINED,
      Buffer.from(`ASCII\0\0\0${ascii(data.comment)}`, "latin1"),
    ),
    ...known(data.focalMm, (f) => rational(0x920a, f)),
    ...known(data.focal35, (f) => short(0xa405, f)),
    ...known(data.lens, (l) => [
      rational(0xa432, l.wideMm, l.teleMm, l.wideF, l.teleF),
      ...known(l.make, (m) => text(0xa433, m)),
      text(0xa434, l.model),
    ]),
    ...size,
  ];

  const gps: Entry[] = [
    bytes(0, BYTE, Buffer.from([2, 3, 0, 0])),
    rational(
      7,
      utc.getUTCHours(),
      utc.getUTCMinutes(),
      utc.getUTCSeconds() + utc.getUTCMilliseconds() / 1000,
    ),
    text(29, date(utc)),
    ...known(data.position, (p) => [
      text(1, p.lat < 0 ? "S" : "N"),
      angle(2, p.lat),
      text(3, p.lon < 0 ? "W" : "E"),
      angle(4, p.lon),
      text(18, "WGS-84"),
    ]),
    ...known(data.altitude, (h) => [
      bytes(5, BYTE, Buffer.from([h < 0 ? 1 : 0])),
      rational(6, h),
    ]),
    // Knots.
    ...known(data.speed, (v) => [
      text(12, "N"),
      rational(13, (v * 3600) / 1852),
    ]),
    ...known(data.courseDeg, (c) => [text(14, "T"), rational(15, c)]),
    ...known(data.directionDeg, (c) => [text(16, "T"), rational(17, c)]),
    ...known(data.target, (t) => [
      text(19, t.lat < 0 ? "S" : "N"),
      angle(20, t.lat),
      text(21, t.lon < 0 ? "W" : "E"),
      angle(22, t.lon),
      ...known(t.bearingDeg, (b) => [text(23, "T"), rational(24, b)]),
      ...known(t.distanceM, (d) => [text(25, "N"), rational(26, d / 1852)]),
    ]),
  ];

  const main = (exifAt: number, gpsAt: number): Entry[] => [
    ...known(data.description, (d) => text(0x010e, d)),
    ...known(data.make, (m) => text(0x010f, m)),
    ...known(data.model, (m) => text(0x0110, m)),
    short(0x0112, 1),
    text(0x0131, data.software),
    text(0x0132, when),
    long(0x8769, exifAt),
    long(0x8825, gpsAt),
  ];
  const header = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]);
  // The pointers' values do not change any length: measure, then write.
  const exifAt = 8 + directory(main(0, 0), 8).length;
  const exifBlock = directory(exif, exifAt);
  const gpsAt = exifAt + exifBlock.length;
  return Buffer.concat([
    header,
    directory(main(exifAt, gpsAt), 8),
    exifBlock,
    directory(gps, gpsAt),
  ]);
}

/** A copy of the picture with this EXIF in place of any it had. */
export function writeExif(jpeg: Buffer, data: ExifData): Buffer {
  const all = segments(jpeg);
  const body = Buffer.concat([
    Buffer.from("Exif\0\0", "latin1"),
    tiff(data, pixels(jpeg, all)),
  ]);
  if (body.length + 2 > 0xffff) throw new Error("EXIF data is too large");
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  const old = all.find((s) => isExif(jpeg, s));
  return Buffer.concat([
    jpeg.subarray(0, 2),
    head,
    body,
    old ? jpeg.subarray(2, old.start) : Buffer.alloc(0),
    jpeg.subarray(old ? old.end : 2),
  ]);
}

/** The UserComment of a picture this plugin wrote; undefined if there is none. */
export function readComment(jpeg: Buffer): string | undefined {
  const at = jpeg.indexOf("ASCII\0\0\0", 0, "latin1");
  if (at < 12) return undefined;
  // The entry that points here says how long the comment is.
  const start = jpeg.indexOf("Exif\0\0", 0, "latin1") + 6;
  for (let i = start; i + 12 <= at; i += 2) {
    if (
      jpeg.readUInt16BE(i) === 0x9286 &&
      jpeg.readUInt16BE(i + 2) === UNDEFINED &&
      jpeg.readUInt32BE(i + 8) === at - start
    ) {
      return jpeg.toString("latin1", at + 8, at + jpeg.readUInt32BE(i + 4));
    }
  }
  return undefined;
}
