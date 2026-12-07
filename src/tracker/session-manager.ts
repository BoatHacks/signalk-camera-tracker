import { parseTrackRequest } from "../api/requests.js";
import type { CameraDriver } from "../camera/driver.js";
import { PoseSource } from "../pose/pose-source.js";
import { isRecord, type DataApi } from "../signalk.js";
import {
  TargetSource,
  type Candidate,
  type TargetRef,
} from "../targets/target-source.js";
import type { CameraConfig, Mounting, PluginSettings } from "../types.js";
import { Tracker, type TrackerSnapshot } from "./tracker.js";

// Owns one driver and one tracker per configured camera, and remembers what is
// being tracked when "resume tracking" is on (SPEC.md §8).

/** Where sessions are kept across restarts. */
export interface SessionStore {
  load(): unknown;
  save(value: unknown): void;
}

export interface SessionManagerDeps {
  settings: PluginSettings;
  data: DataApi;
  createDriver: (camera: CameraConfig) => CameraDriver;
  publish: (snapshot: TrackerSnapshot) => void;
  store?: SessionStore;
  now?: () => number;
  autoRun?: boolean;
}

/** What clients may know about a camera: no address and no credentials. */
export interface CameraSummary {
  id: string;
  name: string;
  backend: CameraConfig["backend"];
  hasPassword: boolean;
  homePreset?: string;
  mounting: Mounting;
  session: TrackerSnapshot;
}

interface Entry {
  config: CameraConfig;
  driver: CameraDriver;
  tracker: Tracker;
}

interface Remembered {
  ref: TargetRef;
  zoom?: number;
}

export class SessionManager {
  private readonly entries = new Map<string, Entry>();
  private readonly targets: TargetSource;
  private readonly remembered = new Map<string, Remembered>();
  private readonly now: () => number;

  constructor(private readonly deps: SessionManagerDeps) {
    const { settings, data } = deps;
    this.now = deps.now ?? Date.now;
    this.targets = new TargetSource(data, settings);
    const pose = new PoseSource(data, settings);
    for (const config of settings.cameras) {
      const driver = deps.createDriver(config);
      const tracker = new Tracker({
        camera: config,
        driver,
        pose,
        targets: this.targets,
        settings,
        now: this.now,
        onChange: (s) => this.changed(s),
        ...(deps.autoRun !== undefined && { autoRun: deps.autoRun }),
      });
      this.entries.set(config.id, { config, driver, tracker });
    }
  }

  private changed(snapshot: TrackerSnapshot): void {
    // A tracker goes idle by itself when it gives up on a lost target.
    if (snapshot.state === "idle") this.forget(snapshot.cameraId);
    this.deps.publish(snapshot);
  }

  private entry(id: string): Entry {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`no camera "${id}"`);
    return entry;
  }

  private persist(): void {
    if (!this.deps.settings.resumeTracking) return;
    this.deps.store?.save(
      Object.fromEntries(
        [...this.remembered].map(([id, r]) => [
          id,
          {
            target:
              r.ref.kind === "position"
                ? {
                    kind: r.ref.kind,
                    position: { latitude: r.ref.lat, longitude: r.ref.lon },
                    name: r.ref.name,
                  }
                : r.ref,
            zoom: r.zoom,
          },
        ]),
      ),
    );
  }

  private forget(id: string): void {
    if (this.remembered.delete(id)) this.persist();
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  cameras(): CameraSummary[] {
    return [...this.entries.values()].map(({ config, tracker }) => ({
      id: config.id,
      name: config.name,
      backend: config.backend,
      hasPassword: config.password !== "",
      ...(config.homePreset && { homePreset: config.homePreset }),
      mounting: config.mounting,
      session: tracker.snapshot(),
    }));
  }

  session(id: string): TrackerSnapshot | undefined {
    return this.entries.get(id)?.tracker.snapshot();
  }

  candidates(): Candidate[] {
    return this.targets.listCandidates(this.now());
  }

  async track(id: string, ref: TargetRef, zoom?: number): Promise<void> {
    const started = this.entry(id).tracker.start(ref, zoom);
    this.remembered.set(id, { ref, ...(zoom !== undefined && { zoom }) });
    this.persist();
    await started;
  }

  /** Run one control step now (the trackers also run on their own timers). */
  async tick(id: string): Promise<void> {
    await this.entry(id).tracker.tick();
  }

  async stop(id: string): Promise<void> {
    const { tracker } = this.entry(id);
    this.forget(id);
    await tracker.stop();
  }

  /** Stop tracking and go to the home preset; rejects if the camera fails. */
  async home(id: string): Promise<void> {
    const { tracker, driver, config } = this.entry(id);
    this.forget(id);
    await tracker.stop();
    if (config.homePreset) await driver.gotoPreset(config.homePreset);
  }

  snapshot(id: string): Promise<{ contentType: string; data: Buffer }> {
    return this.entry(id).driver.snapshot();
  }

  async resume(): Promise<void> {
    if (!this.deps.settings.resumeTracking) return;
    const saved = this.deps.store?.load();
    if (!isRecord(saved)) return;
    for (const [id, value] of Object.entries(saved)) {
      if (!this.entries.has(id) || !isRecord(value)) continue;
      const request = parseTrackRequest({
        target: value.target,
        zoom: value.zoom,
      });
      if (request.ok) await this.track(id, request.ref, request.zoom);
    }
  }

  /** Plugin shutdown: stop every camera, keeping what was tracked for resume. */
  dispose(): void {
    for (const { tracker, driver } of this.entries.values()) {
      tracker.dispose();
      this.deps.publish(tracker.snapshot());
      driver.close();
    }
    this.entries.clear();
  }
}
