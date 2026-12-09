import { describe, expect, it } from "vitest";
import { dhavFrame, interleaved } from "../../src/audio/dhav.js";

const when = new Date(2026, 11, 9, 13, 45, 30, 250);

describe("DHAV frame", () => {
  const payload = Buffer.from([1, 2, 3, 4, 5, 250]);
  const frame = dhavFrame({ sequence: 7, time: when, payload });

  it("is 48 bytes longer than the audio, with a header and a trailer", () => {
    expect(frame.length).toBe(48 + payload.length);
    expect(frame.subarray(0, 8)).toEqual(
      Buffer.from([0x44, 0x48, 0x41, 0x56, 0xf0, 0x00, 0x01, 0x00]),
    );
    expect(frame.readUInt32LE(8)).toBe(7);
    expect(frame.readUInt32LE(12)).toBe(frame.length);
    expect(frame.subarray(frame.length - 8, frame.length - 4).toString()).toBe(
      "dhav",
    );
    expect(frame.readUInt32LE(frame.length - 4)).toBe(frame.length);
  });

  it("carries the date in the camera's packed form", () => {
    const packed = frame.readUInt32LE(16);
    expect(packed >>> 26).toBe(26);
    expect((packed >>> 22) & 0xf).toBe(12);
    expect((packed >>> 17) & 0x1f).toBe(9);
    expect((packed >>> 12) & 0x1f).toBe(13);
    expect((packed >>> 6) & 0x3f).toBe(45);
    expect(packed & 0x3f).toBe(30);
    expect(frame.readUInt16LE(20)).toBe(250);
  });

  it("has the header check byte and the fixed fields", () => {
    expect(frame[22]).toBe(0x10);
    let sum = 0;
    for (let i = 0; i < 23; i++) sum += frame[i]!;
    expect(frame[23]).toBe(sum & 0xff);
    expect([...frame.subarray(24, 32)]).toEqual([
      0x83, 0x01, 0x0e, 0x02, 0x96, 0x01, 0x00, 0x00,
    ]);
    expect(frame[32]).toBe(0x88);
    expect([...frame.subarray(37, 40)]).toEqual([0, 0, 0]);
  });

  it("checks the audio with the sum of its bytes shifted by position", () => {
    let sum = 0;
    payload.forEach((b, i) => {
      sum = (sum + ((b << ((i % 4) * 8)) >>> 0)) >>> 0;
    });
    expect(frame.readUInt32LE(33)).toBe(sum);
    expect(frame.subarray(40, 40 + payload.length)).toEqual(payload);
  });
});

describe("interleaved packet", () => {
  it("is a dollar sign, the channel and a 4-byte big-endian length", () => {
    const data = Buffer.from([9, 8, 7]);
    const packet = interleaved(10, data);
    expect([...packet.subarray(0, 2)]).toEqual([0x24, 10]);
    expect(packet.readUInt32BE(2)).toBe(3);
    expect(packet.subarray(6)).toEqual(data);
  });
});
