import type { CameraConfig } from "../types.js";
import { DahuaDriver } from "./dahua-driver.js";
import type { CameraDriver } from "./driver.js";
import { OnvifDriver } from "./onvif-driver.js";
import { calibrateZoom } from "./zoom-calibration.js";

function createBackend(
  config: CameraConfig,
  opts: { speedFraction?: number },
): CameraDriver {
  switch (config.backend) {
    case "dahua":
      return new DahuaDriver(config);
    case "onvif":
      return new OnvifDriver(config, opts);
  }
}

export function createDriver(
  config: CameraConfig,
  opts: { speedFraction?: number } = {},
): CameraDriver {
  return calibrateZoom(createBackend(config, opts), config.zoomCalibration);
}
