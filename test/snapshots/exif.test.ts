import { describe, expect, it } from "vitest";
import { readComment, writeExif } from "../../src/snapshots/exif.js";
import { parseExif, tinyJpeg } from "../helpers/jpeg.js";

const degrees = (v: unknown) => {
  const [d, m, s] = v as number[];
  return d! + m! / 60 + s! / 3600;
};

const full = {
  takenAt: new Date("2026-12-08T20:45:01.123Z"),
  offsetMinutes: 60,
  software: "tracker 1.0",
  comment: '{"name":"Æbelø"}',
  description: "Sea Wolf, MMSI 244060000",
  make: "Dahua",
  model: "X1",
  focalMm: 7.8,
  focal35: 88,
  lens: {
    make: "Dahua",
    model: "X1 built-in",
    wideMm: 2.7,
    teleMm: 13.5,
    wideF: 1.6,
    teleF: 3,
  },
  position: { lat: -33.8567, lon: 151.2152 },
  altitude: 15,
  speed: 3,
  courseDeg: 271.5,
  directionDeg: 45,
  target: {
    lat: 40.5,
    lon: -0.25,
    bearingDeg: 46,
    distanceM: 1852,
  },
};

describe("EXIF", () => {
  it("records time, camera, position, direction and target", () => {
    const { main, exif, gps } = parseExif(writeExif(tinyJpeg(), full));
    expect(main[0x010e]).toBe("Sea Wolf, MMSI 244060000");
    expect(main[0x010f]).toBe("Dahua");
    expect(main[0x0110]).toBe("X1");
    expect(main[0x0112]).toBe(1);
    expect(main[0x0131]).toBe("tracker 1.0");
    // Ship's time, with its offset.
    expect(exif[0x9003]).toBe("2026:12:08 21:45:01");
    expect(exif[0x9004]).toBe("2026:12:08 21:45:01");
    expect(exif[0x9011]).toBe("+01:00");
    expect(exif[0x9291]).toBe("123");
    expect(exif[0x920a]).toBeCloseTo(7.8);
    expect(exif[0xa405]).toBe(88);
    expect(exif[0xa432]).toEqual([2.7, 13.5, 1.6, 3]);
    expect(exif[0xa433]).toBe("Dahua");
    expect(exif[0xa434]).toBe("X1 built-in");
    expect(exif[0xa002]).toBe(2560);
    expect(exif[0xa003]).toBe(1440);
    expect(gps[1]).toBe("S");
    expect(degrees(gps[2])).toBeCloseTo(33.8567, 5);
    expect(gps[3]).toBe("E");
    expect(degrees(gps[4])).toBeCloseTo(151.2152, 5);
    expect(gps[6]).toBeCloseTo(15);
    expect(gps[7]).toEqual([20, 45, 1.123]);
    expect(gps[12]).toBe("N");
    expect(gps[13]).toBeCloseTo(5.83, 2);
    expect(gps[15]).toBeCloseTo(271.5);
    expect(gps[17]).toBeCloseTo(45);
    expect(gps[18]).toBe("WGS-84");
    expect(degrees(gps[20])).toBeCloseTo(40.5, 5);
    expect(gps[21]).toBe("W");
    expect(gps[24]).toBeCloseTo(46);
    expect(gps[26]).toBeCloseTo(1);
    expect(gps[29]).toBe("2026:12:08");
  });

  it("keeps any text intact in the comment, as plain ASCII", () => {
    const jpeg = writeExif(tinyJpeg(), full);
    const raw = parseExif(jpeg).exif[0x9286] as Buffer;
    expect(raw.toString("latin1", 0, 8)).toBe("ASCII\0\0\0");
    expect([...raw.subarray(8)].every((b) => b < 128)).toBe(true);
    expect(JSON.parse(readComment(jpeg)!)).toEqual({ name: "Æbelø" });
  });

  it("leaves out what is not known", () => {
    const { main, exif, gps } = parseExif(
      writeExif(tinyJpeg(), {
        takenAt: full.takenAt,
        offsetMinutes: 0,
        software: "t",
        comment: "{}",
      }),
    );
    expect(main).not.toHaveProperty(String(0x010f));
    expect(exif).not.toHaveProperty(String(0x920a));
    expect(exif).not.toHaveProperty(String(0xa405));
    expect(exif).not.toHaveProperty(String(0xa432));
    expect(exif).not.toHaveProperty(String(0xa434));
    expect(Object.keys(gps)).toEqual(["0", "7", "29"]);
  });

  it("keeps the picture data", () => {
    const plain = tinyJpeg();
    const tagged = writeExif(plain, full);
    expect(tagged.subarray(0, 2)).toEqual(plain.subarray(0, 2));
    expect(tagged.subarray(-plain.length + 2)).toEqual(plain.subarray(2));
    // Tagging again replaces rather than stacks.
    expect(writeExif(tagged, full)).toEqual(tagged);
  });

  it("refuses something that is not a JPEG", () => {
    expect(() => writeExif(Buffer.from("nope"), full)).toThrow("JPEG");
  });
});
