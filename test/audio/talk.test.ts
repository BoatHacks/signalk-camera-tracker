import { afterEach, describe, expect, it } from "vitest";
import { playTalk } from "../../src/audio/talk.js";
import { CameraError } from "../../src/camera/driver.js";
import { startFakeRtsp, type FakeRtsp } from "../helpers/fake-rtsp.js";

let camera: FakeRtsp | undefined;
afterEach(async () => {
  await camera?.close();
  camera = undefined;
});

const base = (port: number) => ({
  host: "127.0.0.1",
  port,
  user: "admin",
  password: "secret",
  paceMs: 0,
  timeoutMs: 1000,
});
const audio = (n: number) => Buffer.alloc(n, 0x55);

describe("talk stream", () => {
  it("walks through the exchange and finishes with a teardown", async () => {
    camera = await startFakeRtsp();
    await playTalk({ ...base(camera.port), audio: audio(640) });
    expect(camera.methods()).toEqual([
      "DESCRIBE",
      "SETUP",
      "SETUP",
      "SETUP",
      "PLAY",
      "TEARDOWN",
    ]);
    const describe_ = camera.requests.find(
      (r) => r.method === "DESCRIBE" && r.authorized,
    )!;
    expect(describe_.url).toBe(
      `rtsp://127.0.0.1:${camera.port}/cam/realmonitor?channel=1&subtype=5&proto=Private3`,
    );
    expect(describe_.headers.require).toBe("www.onvif.org/ver20/backchannel");
    const transports = camera.requests
      .filter((r) => r.method === "SETUP" && r.authorized)
      .map((r) => r.headers.transport);
    expect(transports).toEqual([
      "DH/AVP/TCP;unicast;interleaved=2-3",
      "DH/AVP/TCP;unicast;interleaved=6-7",
      "DH/AVP/TCP;unicast;interleaved=10-11",
    ]);
    const tracks = camera.requests
      .filter((r) => r.method === "SETUP" && r.authorized)
      .map((r) => r.url.split("/").at(-1));
    expect(tracks).toEqual(["trackID=1", "trackID=3", "trackID=5"]);
    const play = camera.requests.find((r) => r.method === "PLAY")!;
    expect(play.headers.session).toBe("4711");
  });

  it("sends the audio on channel 10, 80 ms of it in each frame", async () => {
    camera = await startFakeRtsp();
    const sound = Buffer.from(Array.from({ length: 1500 }, (_, i) => i % 256));
    await playTalk({ ...base(camera.port), audio: sound });
    expect(camera.frames.length).toBe(3);
    expect(camera.frames.every((f) => f.channel === 10)).toBe(true);
    const payloads = camera.frames.map((f) => f.data.subarray(40, -8));
    expect(payloads.map((p) => p.length)).toEqual([640, 640, 640]);
    expect(Buffer.concat(payloads).subarray(0, 1500)).toEqual(sound);
    // The last frame is filled up with A-law silence.
    expect(payloads[2]!.subarray(220).every((b) => b === 0xd5)).toBe(true);
    const sequences = camera.frames.map((f) => f.data.readUInt32LE(8));
    expect(sequences[1]! - sequences[0]!).toBe(1);
    expect(sequences[2]! - sequences[1]!).toBe(1);
  });

  it("paces the frames in real time", async () => {
    camera = await startFakeRtsp();
    const started = Date.now();
    await playTalk({
      ...base(camera.port),
      paceMs: 30,
      audio: audio(640 * 4),
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(80);
  });

  it("sends a few frames ahead of real time and lets them play out", async () => {
    camera = await startFakeRtsp();
    const started = Date.now();
    await playTalk({
      ...base(camera.port),
      paceMs: 40,
      leadFrames: 3,
      audio: audio(640 * 5),
    });
    // 5 frames of 40 ms, three of them sent at once: the last goes out after 80 ms
    // and the lead is waited out after it.
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);
    expect(camera.frames).toHaveLength(5);
  });

  it("stops when asked and still says goodbye", async () => {
    camera = await startFakeRtsp();
    const stop = new AbortController();
    const playing = playTalk({
      ...base(camera.port),
      paceMs: 20,
      audio: audio(640 * 200),
      signal: stop.signal,
    });
    setTimeout(() => stop.abort(), 100);
    await playing;
    expect(camera.frames.length).toBeGreaterThan(0);
    expect(camera.frames.length).toBeLessThan(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(camera.methods().at(-1)).toBe("TEARDOWN");
  });

  it("says the credentials were refused", async () => {
    camera = await startFakeRtsp();
    await expect(
      playTalk({ ...base(camera.port), password: "wrong", audio: audio(640) }),
    ).rejects.toMatchObject({ code: "auth" });
    expect(camera.frames).toHaveLength(0);
  });

  it("says the camera cannot be reached", async () => {
    camera = await startFakeRtsp();
    const { port } = camera;
    await camera.close();
    camera = undefined;
    await expect(
      playTalk({ ...base(port), audio: audio(640) }),
    ).rejects.toBeInstanceOf(CameraError);
    await expect(
      playTalk({ ...base(port), audio: audio(640) }),
    ).rejects.toMatchObject({ code: "network" });
  });

  it("gives up on a camera that does not answer", async () => {
    camera = await startFakeRtsp({ silent: true });
    await expect(
      playTalk({ ...base(camera.port), timeoutMs: 150, audio: audio(640) }),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("does nothing for no audio", async () => {
    camera = await startFakeRtsp();
    await playTalk({ ...base(camera.port), audio: Buffer.alloc(0) });
    expect(camera.requests).toHaveLength(0);
  });
});
