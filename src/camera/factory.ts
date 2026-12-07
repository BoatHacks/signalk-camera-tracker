import type { CameraConfig } from "../types.js";
import { DahuaDriver } from "./dahua-driver.js";
import type { CameraDriver } from "./driver.js";

export function createDriver(config: CameraConfig): CameraDriver {
  switch (config.backend) {
    case "dahua":
      return new DahuaDriver(config);
    default:
      throw new Error(`backend "${config.backend}" is not available yet`);
  }
}
