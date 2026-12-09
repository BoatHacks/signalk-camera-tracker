// The framing of the camera's talk stream (docs/camera-findings.md, "Live
// audio"): audio goes in DHAV frames, those in interleaved RTSP packets.

export interface DhavInput {
  sequence: number;
  time: Date;
  /** G.711 A-law audio. */
  payload: Buffer;
}

const HEADER = 40;
const TRAILER = 8;

function packedDate(t: Date): number {
  return (
    (((t.getFullYear() - 2000) << 26) |
      ((t.getMonth() + 1) << 22) |
      (t.getDate() << 17) |
      (t.getHours() << 12) |
      (t.getMinutes() << 6) |
      t.getSeconds()) >>>
    0
  );
}

export function dhavFrame({ sequence, time, payload }: DhavInput): Buffer {
  const length = HEADER + payload.length + TRAILER;
  const frame = Buffer.alloc(length);
  frame.write("DHAV", 0, "latin1");
  frame.set([0xf0, 0x00, 0x01, 0x00], 4);
  frame.writeUInt32LE(sequence >>> 0, 8);
  frame.writeUInt32LE(length, 12);
  frame.writeUInt32LE(packedDate(time), 16);
  frame.writeUInt16LE(time.getMilliseconds(), 20);
  frame[22] = 0x10;
  let sum = 0;
  for (let i = 0; i < 23; i++) sum += frame[i]!;
  frame[23] = sum & 0xff;
  frame.set([0x83, 0x01, 0x0e, 0x02, 0x96, 0x01, 0x00, 0x00], 24);
  frame[32] = 0x88;
  let check = 0;
  for (let i = 0; i < payload.length; i++) {
    check = (check + ((payload[i]! << ((i % 4) * 8)) >>> 0)) >>> 0;
  }
  frame.writeUInt32LE(check, 33);
  payload.copy(frame, HEADER);
  frame.write("dhav", HEADER + payload.length, "latin1");
  frame.writeUInt32LE(length, HEADER + payload.length + 4);
  return frame;
}

/** An interleaved RTSP packet; this camera wants a 4-byte length, not 2. */
export function interleaved(channel: number, data: Buffer): Buffer {
  const packet = Buffer.alloc(6 + data.length);
  packet[0] = 0x24;
  packet[1] = channel;
  packet.writeUInt32BE(data.length, 2);
  data.copy(packet, 6);
  return packet;
}
