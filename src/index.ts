import { fileLibrary } from "./audio/phrases.js";
import { fileFragments } from "./audio/speech.js";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "@signalk/server-api";
import { Publisher, type PublishedDelta } from "./api/publish.js";
import { parseTrackRequest } from "./api/requests.js";
import { registerRoutes, type AccessRouter } from "./api/routes.js";
import { createDriver } from "./camera/factory.js";
import { buildSchema, mergeSettings } from "./config.js";
import {
  registerPlotterExtension,
  type ResourceProviderHost,
} from "./extension/plotter-extension.js";
import { isRecord, type DataApi } from "./signalk.js";
import {
  SessionManager,
  type SessionStore,
} from "./tracker/session-manager.js";

// Plugin entry point: configuration, wiring and the Signal K PUT handlers
// (ARCHITECTURE.md §2.6).

export interface ActionResult {
  state: "COMPLETED" | "PENDING";
  statusCode?: number;
  message?: string;
}

type ActionHandler = (
  context: string,
  path: string,
  value: unknown,
  done: (result: ActionResult) => void,
) => ActionResult;

/** The part of the Signal K server API this plugin uses. */
export interface App extends DataApi, ResourceProviderHost {
  debug(msg: string): void;
  error(msg: string): void;
  setPluginStatus(msg: string): void;
  setPluginError(msg: string): void;
  handleMessage(id: string, delta: PublishedDelta): void;
  registerPutHandler(
    context: string,
    path: string,
    handler: ActionHandler,
  ): void;
  getDataDirPath(): string;
  resourcesApi?: {
    listResources(
      type: string,
      query: Record<string, unknown>,
    ): Promise<Record<string, unknown>>;
  };
  setDefaultMetadata?(path: string, meta: object): Promise<void>;
  savePluginOptions?(options: object, done: (error?: unknown) => void): void;
}

const PLUGIN_ID = "signalk-camera-tracker";

const VERSION = (
  JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ) as { version: string }
).version;

function fileStore(app: App, name: string): SessionStore {
  const file = () => join(app.getDataDirPath(), `${name}.json`);
  return {
    load() {
      try {
        return JSON.parse(readFileSync(file(), "utf8")) as unknown;
      } catch {
        return undefined;
      }
    },
    save(value) {
      try {
        writeFileSync(file(), JSON.stringify(value));
      } catch (e) {
        app.error(`could not save ${name}: ${String(e)}`);
      }
    },
  };
}

const done = (statusCode: number, message?: string): ActionResult => ({
  state: "COMPLETED",
  statusCode,
  ...(message && { message }),
});

export default function plugin(app: App): Plugin {
  let manager: SessionManager | undefined;

  function registerPuts(id: string): void {
    const path = (action: string) => `sensors.cameraTracker.${id}.${action}`;
    app.registerPutHandler(
      "vessels.self",
      path("track"),
      (_context, _path, value) => {
        const request = parseTrackRequest(value);
        if (!request.ok) return done(400, request.message);
        if (!manager?.has(id)) return done(503, "plugin is not running");
        void manager.track(id, request.ref, request.zoom);
        return done(200);
      },
    );
    for (const action of ["stop", "home"] as const) {
      app.registerPutHandler(
        "vessels.self",
        path(action),
        (_context, _path, _value, reply) => {
          if (!manager?.has(id)) return done(503, "plugin is not running");
          manager[action](id).then(
            () => reply(done(200)),
            (e: unknown) =>
              reply(done(502, e instanceof Error ? e.message : "failed")),
          );
          return { state: "PENDING" };
        },
      );
    }
  }

  /** Units of the published values, so clients can show the user's own. */
  function describePaths(id: string): void {
    const angle = { units: "rad", displayUnits: { category: "angle" } };
    const meta = {
      pan: angle,
      tilt: angle,
      bearing: angle,
      range: { units: "m", displayUnits: { category: "distance" } },
    };
    for (const [name, value] of Object.entries(meta)) {
      app
        .setDefaultMetadata?.(`sensors.cameraTracker.${id}.${name}`, value)
        .catch((e: unknown) => app.debug(`metadata: ${String(e)}`));
    }
  }

  /** Write what the webapp changed back into the saved plugin configuration. */
  function saveCamera(
    config: object,
    id: string,
    change: (saved: Record<string, unknown>) => void,
  ): void {
    const cameras = (config as { cameras?: unknown }).cameras;
    if (!Array.isArray(cameras)) return;
    const saved = cameras.find(
      (c): c is Record<string, unknown> =>
        isRecord(c) && typeof c.id === "string" && c.id.trim() === id,
    );
    if (!saved) return;
    change(saved);
    app.savePluginOptions?.(config, (e) => {
      if (e)
        app.error(
          `could not save the camera settings: ${e instanceof Error ? e.message : "unknown error"}`,
        );
    });
  }

  const instance: Plugin = {
    id: PLUGIN_ID,
    name: "Camera Tracker",
    description:
      "Points boat-mounted PTZ cameras at AIS, radar or manually chosen targets.",

    schema: () => buildSchema(),

    start(config: object) {
      const { settings, warnings } = mergeSettings(config);
      for (const warning of warnings) app.debug(`config: ${warning}`);
      const publisher = new Publisher((delta) =>
        app.handleMessage(PLUGIN_ID, delta),
      );
      const states = new Map<string, string>();
      const problems = new Map<string, string>();
      const status = () => {
        const n = settings.cameras.length;
        if (n === 0) return app.setPluginStatus("No cameras configured");
        const busy = [...states.values()].filter((s) => s !== "idle").length;
        const notes = [...problems].map(([id, p]) => `; ${id}: ${p}`).join("");
        app.setPluginStatus(
          `${n} camera${n === 1 ? "" : "s"} configured, ${busy ? `${busy} tracking` : "idle"}${notes}`,
        );
      };
      manager = new SessionManager({
        settings,
        data: app,
        createDriver: (camera) =>
          createDriver(camera, {
            speedFraction: settings.maxSlewSpeedFraction,
          }),
        publish: (snapshot) => {
          publisher.publish(snapshot);
          states.set(snapshot.cameraId, snapshot.state);
          status();
        },
        store: fileStore(app, "sessions"),
        captionStore: fileStore(app, "captions"),
        viewStore: fileStore(app, "views"),
        phrases: fileLibrary(),
        fragments: fileFragments(),
        ...(app.resourcesApi && {
          waypoints: {
            listResources: (query) =>
              app.resourcesApi!.listResources("waypoints", query),
          },
        }),
        pictureDir: join(app.getDataDirPath(), "snapshots"),
        videoDir: join(app.getDataDirPath(), "videos"),
        software: `${PLUGIN_ID} ${VERSION}`,
        saveMounting: (camera) =>
          saveCamera(config, camera.id, (saved) => {
            saved.mounting = {
              ...(isRecord(saved.mounting) ? saved.mounting : {}),
              panZero: camera.mounting.panZero,
            };
          }),
        saveFollow: (camera) =>
          saveCamera(config, camera.id, (saved) => {
            saved.followClosest = camera.followClosest;
            saved.lookout = camera.lookout;
          }),
        onProblem: (id, message) => {
          problems.set(id, message);
          app.error(`${id}: ${message}`);
          status();
        },
      });
      for (const camera of settings.cameras) {
        registerPuts(camera.id);
        describePaths(camera.id);
      }
      status();
      registerPlotterExtension(app, VERSION, () => manager !== undefined);
      const running = manager;
      void running.resume().then(() => running.startWatching());
    },

    stop() {
      manager?.dispose();
      manager = undefined;
      app.setPluginStatus("Stopped");
    },
  };

  return Object.assign(instance, {
    registerWithRouter: (router: AccessRouter) =>
      registerRoutes(router, () => manager),
  });
}
