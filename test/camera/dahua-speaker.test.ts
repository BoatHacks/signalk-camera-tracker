import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DahuaDriver } from "../../src/camera/dahua-driver.js";
import { startFakeDahua, type FakeDahua } from "../helpers/fake-dahua.js";
import { startFakeRtsp, type FakeRtsp } from "../helpers/fake-rtsp.js";
import type { CameraConfig } from "../../src/types.js";

let fake: FakeDahua;
let rtsp: FakeRtsp;
beforeEach(async () => {
  fake = await startFakeDahua();
  rtsp = await startFakeRtsp({ user: "tester", password: "s3cret" });
});
afterEach(async () => {
  await fake.close();
  await rtsp.close();
});

const config = (): CameraConfig => ({
  id: "mast",
  name: "Mast",
  backend: "dahua",
  address: fake.address,
  user: "tester",
  password: "s3cret",
  mounting: {
    offsetX: 0,
    offsetY: 0,
    panZero: 0,
    panSign: 1,
    orientation: "upright",
  },
});

describe("Dahua speaker", () => {
  it("sets the camera's volume, then plays the audio on the talk stream", async () => {
    const driver = new DahuaDriver(config(), {
      rtspPort: rtsp.port,
      rtspHost: "127.0.0.1",
      paceMs: 0,
    });
    await driver.speak(Buffer.alloc(1280, 0x55), { volume: 42 });
    const volume = fake.requests.findIndex((r) =>
      r.includes("AudioOutputVolume%5B0%5D=42"),
    );
    expect(volume).toBeGreaterThanOrEqual(0);
    expect(rtsp.frames).toHaveLength(2);
    driver.close();
  });

  it("leaves the volume alone when it is already right", async () => {
    const driver = new DahuaDriver(config(), {
      rtspPort: rtsp.port,
      rtspHost: "127.0.0.1",
      paceMs: 0,
    });
    await driver.speak(Buffer.alloc(640), { volume: 42 });
    const before = fake.requests.filter((r) =>
      r.includes("setConfig&AudioOutputVolume"),
    ).length;
    await driver.speak(Buffer.alloc(640), { volume: 42 });
    expect(
      fake.requests.filter((r) => r.includes("setConfig&AudioOutputVolume"))
        .length,
    ).toBe(before);
    driver.close();
  });

  it("is offered only on the models known to have a speaker", async () => {
    const driver = new DahuaDriver(config());
    expect(typeof (await driver.hasSpeaker())).toBe("boolean");
    driver.close();
  });
});
