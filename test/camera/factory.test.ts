import { describe, expect, it } from "vitest";
import { createDriver } from "../../src/camera/factory.js";
import { DahuaDriver } from "../../src/camera/dahua-driver.js";
import { OnvifDriver } from "../../src/camera/onvif-driver.js";
import type { CameraConfig } from "../../src/types.js";

const base: CameraConfig = {
  id: "c",
  name: "C",
  backend: "dahua",
  address: "127.0.0.1",
  user: "u",
  password: "p",
  mounting: {
    offsetX: 0,
    offsetY: 0,
    panZero: 0,
    panSign: 1,
    orientation: "upright",
  },
};

describe("createDriver", () => {
  it("creates a Dahua driver for the dahua backend", () => {
    const d = createDriver(base);
    expect(d).toBeInstanceOf(DahuaDriver);
    d.close();
  });

  it("applies a zoom calibration on top of the backend", () => {
    const d = createDriver({
      ...base,
      zoomCalibration: [{ reported: 4, actual: 3 }],
    });
    expect(d).not.toBeInstanceOf(DahuaDriver);
    d.close();
  });

  it("creates an ONVIF driver for the onvif backend", () => {
    const d = createDriver({ ...base, backend: "onvif" });
    expect(d).toBeInstanceOf(OnvifDriver);
    d.close();
  });
});
