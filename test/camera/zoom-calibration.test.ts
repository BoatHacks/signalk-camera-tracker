import { describe, expect, it } from "vitest";
import { calibrateZoom, zoomCurve } from "../../src/camera/zoom-calibration.js";
import { FakeDriver } from "../helpers/fake-driver.js";

const points = [
  { reported: 2, actual: 1.5 },
  { reported: 4, actual: 3 },
];

describe("zoomCurve", () => {
  const curve = zoomCurve(points);

  it("interpolates between the measured points, from 1x", () => {
    expect(curve.toActual(1)).toBe(1);
    expect(curve.toActual(1.5)).toBeCloseTo(1.25, 9);
    expect(curve.toActual(3)).toBeCloseTo(2.25, 9);
    expect(curve.toReported(2.25)).toBeCloseTo(3, 9);
    expect(curve.toReported(1.25)).toBeCloseTo(1.5, 9);
  });

  it("keeps the last ratio beyond the last point", () => {
    expect(curve.toActual(6)).toBeCloseTo(4.5, 9);
    expect(curve.toReported(4.5)).toBeCloseTo(6, 9);
  });

  it("lets a point at 1x correct the widest setting too", () => {
    const wide = zoomCurve([{ reported: 1, actual: 1.1 }, ...points]);
    expect(wide.toActual(1)).toBeCloseTo(1.1, 9);
  });
});

describe("calibrateZoom", () => {
  it("speaks true magnification to the caller and reported zoom to the camera", async () => {
    const camera = new FakeDriver();
    const driver = calibrateZoom(camera, points);
    const caps = await driver.caps();
    expect(caps.limits.zoomMin).toBe(1);
    expect(caps.limits.zoomMax).toBeCloseTo(0.75 * 3.95, 9);
    await driver.moveAbsolute({ pan: 10, tilt: 5, zoom: 2.25 });
    expect(camera.absolute[0]!.zoom).toBeCloseTo(3, 9);
    expect((await driver.pose()).zoom).toBeCloseTo(2.25, 9);
    await driver.moveAbsolute({ pan: 10, tilt: 5 });
    expect(camera.absolute[1]).not.toHaveProperty("zoom");
  });

  it("passes everything else through", async () => {
    const camera = new FakeDriver();
    const driver = calibrateZoom(camera, points);
    await driver.moveVelocity({ pan: 1, tilt: 0 });
    await driver.stop();
    await driver.gotoPreset("3");
    await driver.snapshot();
    driver.close();
    expect(camera.commands).toEqual(["vel", "stop", "preset:3", "close"]);
  });

  it("leaves a camera without calibration alone", () => {
    const camera = new FakeDriver();
    expect(calibrateZoom(camera, undefined)).toBe(camera);
  });
});
