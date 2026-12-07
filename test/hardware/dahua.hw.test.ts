import { afterAll, describe, expect, it } from "vitest";
import { DahuaDriver } from "../../src/camera/dahua-driver.js";
import type { CameraConfig } from "../../src/types.js";

// Runs against a real Dahua camera, only when asked:
//   CAMERA_HW=1 CAMERA_ADDRESS=<ip> CAMERA_USER=<user> CAMERA_PASSWORD=<pw> \
//   CAMERA_HOME_PRESET=3 npm test
// It makes small moves and returns the camera to its home preset.

const enabled = process.env.CAMERA_HW === "1";
const config: CameraConfig = {
  id: "hw",
  name: "Hardware test camera",
  backend: "dahua",
  address: process.env.CAMERA_ADDRESS ?? "",
  user: process.env.CAMERA_USER ?? "",
  password: process.env.CAMERA_PASSWORD ?? "",
  mounting: {
    offsetX: 0,
    offsetY: 0,
    panZero: 0,
    panSign: 1,
    orientation: "upright",
  },
};
const home = process.env.CAMERA_HOME_PRESET ?? "3";

const settle = async (driver: DahuaDriver, ms = 20000) => {
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, 800));
  while (Date.now() - t0 < ms) {
    if (!(await driver.pose()).moving) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("camera did not stop moving");
};

describe.skipIf(!enabled)("Dahua hardware", () => {
  const driver = new DahuaDriver(config, { timeoutMs: 6000 });
  afterAll(async () => {
    await driver.stop().catch(() => undefined);
    await driver.gotoPreset(home).catch(() => undefined);
    driver.close();
  });

  it("reads limits and a plausible pose", async () => {
    const caps = await driver.caps();
    expect(caps.limits.panMax).toBeGreaterThan(300);
    const pose = await driver.pose();
    expect(pose.zoom).toBeGreaterThanOrEqual(1);
  });

  it("moves to an absolute pose and reports it back", async () => {
    await driver.moveAbsolute({ pan: 100, tilt: 40, zoom: 1 });
    await settle(driver);
    const pose = await driver.pose();
    expect(pose.pan).toBeCloseTo(100, 0);
    expect(pose.tilt).toBeCloseTo(40, 0);
  }, 40000);

  it("zooms to the requested magnification", async () => {
    await driver.moveAbsolute({ pan: 100, tilt: 40, zoom: 2.4 });
    await settle(driver);
    expect((await driver.pose()).zoom).toBeCloseTo(2.4, 1);
  }, 40000);

  it("runs a velocity move and stops", async () => {
    const before = (await driver.pose()).pan;
    await driver.moveVelocity({ pan: 0.5, tilt: 0 });
    await new Promise((r) => setTimeout(r, 1200));
    await driver.moveVelocity({ pan: 0, tilt: 0 });
    await settle(driver);
    expect((await driver.pose()).pan).toBeGreaterThan(before + 3);
  }, 40000);

  it("fetches a JPEG snapshot", async () => {
    const s = await driver.snapshot();
    expect(s.contentType).toContain("jpeg");
    expect(s.data[0]).toBe(0xff);
  });

  it("returns to the home preset", async () => {
    await driver.gotoPreset(home);
    await settle(driver);
    expect((await driver.pose()).moving).toBe(false);
  }, 40000);
});
