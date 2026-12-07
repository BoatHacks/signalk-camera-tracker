import type { Plugin } from "@signalk/server-api";
import { buildSchema, mergeSettings } from "./config.js";
import type { PluginSettings } from "./types.js";

// Plugin entry point. For now it only handles lifecycle and configuration;
// pose, target, camera and tracker components are wired in here by later
// milestones (see ARCHITECTURE.md §2 and docs/plans/README.md).

/** The part of the Signal K server API this plugin uses. */
export interface App {
  debug(msg: string): void;
  error(msg: string): void;
  setPluginStatus(msg: string): void;
  setPluginError(msg: string): void;
}

export default function plugin(app: App): Plugin {
  let settings: PluginSettings | null = null;

  return {
    id: "signalk-camera-tracker",
    name: "Camera Tracker",
    description:
      "Points boat-mounted PTZ cameras at AIS, radar or manually chosen targets.",

    schema: () => buildSchema(),

    start(config: object) {
      const { settings: merged, warnings } = mergeSettings(config);
      settings = merged;
      for (const warning of warnings) app.debug(`config: ${warning}`);
      const n = settings.cameras.length;
      app.setPluginStatus(
        n === 0
          ? "No cameras configured"
          : `${n} camera${n === 1 ? "" : "s"} configured, idle`,
      );
    },

    stop() {
      settings = null;
      app.setPluginStatus("Stopped");
    },
  };
}
