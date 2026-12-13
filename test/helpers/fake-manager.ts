import { mergeSettings } from "../../src/config.js";
import {
  SessionManager,
  type SessionManagerDeps,
  type SessionStore,
} from "../../src/tracker/session-manager.js";
import { offsetPosition } from "../../src/geometry/earth.js";
import type { TrackerSnapshot } from "../../src/tracker/tracker.js";
import type { PhraseLibrary } from "../../src/audio/phrases.js";
import type { FragmentLibrary } from "../../src/audio/speech.js";
import { FakeDriver } from "./fake-driver.js";
import { fakeData, leaf, NOW } from "./fake-data.js";

export const SHIP = "urn:mrn:imo:mmsi:244060000";
const OWN = { lat: 40.6, lon: 0.6 };

export function memoryStore(initial: unknown = undefined): SessionStore & {
  saved: unknown;
} {
  const store = {
    saved: initial,
    load: () => store.saved,
    save: (value: unknown) => {
      store.saved = value;
    },
  };
  return store;
}

/** Two phrases, of 1000 and 2000 bytes of audio. */
export const PHRASES: PhraseLibrary = {
  list: () => [
    { id: "first", text: "First phrase." },
    { id: "second", text: "Second phrase." },
  ],
  audio: (id) =>
    Promise.resolve(
      id === "first"
        ? Buffer.alloc(1000)
        : id === "second"
          ? Buffer.alloc(2000)
          : undefined,
    ),
};

export const OTHER = "urn:mrn:imo:mmsi:244060001";

export function makeManager(
  over: {
    resumeTracking?: boolean;
    store?: SessionStore;
    captionStore?: SessionStore;
    viewStore?: SessionStore;
    waypoints?: { listResources(q: object): Promise<Record<string, unknown>> };
    pictureDir?: string;
    videoDir?: string;
    videoSpawn?: SessionManagerDeps["videoSpawn"];
    /** Extra settings for the camera "mast". */
    mast?: Record<string, unknown>;
    settings?: Record<string, unknown>;
    sirenModel?: boolean;
    /** Cameras with a white light (default yes). */
    lightModel?: boolean;
    /** Cameras that have a speaker (default yes). */
    speakerModel?: boolean;
    phrases?: PhraseLibrary;
    fragments?: FragmentLibrary;
    now?: () => number;
    onProblem?: (cameraId: string, message: string) => void;
  } = {},
) {
  const ship = offsetPosition(OWN, 0, 1000);
  const alerts: Record<string, unknown> = {};
  const mobs: Record<string, unknown> = {};
  const others: Record<string, unknown> = {};
  const data = fakeData({
    vessels: Object.assign(others, {
      "urn:mrn:imo:mmsi:111111111": {
        notifications: { navigation: { closestApproach: alerts }, mob: mobs },
        navigation: {
          position: leaf({ latitude: OWN.lat, longitude: OWN.lon }),
          headingTrue: leaf(0),
        },
        design: { airHeight: leaf(15) },
      },
      [SHIP]: {
        name: "Sea Wolf",
        navigation: {
          position: leaf({ latitude: ship.lat, longitude: ship.lon }),
        },
      },
    }),
  });
  /** Put a vessel this far east of own ship, or take it away. */
  const place = (id: string, metres?: number) => {
    if (metres === undefined) {
      delete others[id];
      return;
    }
    const at = offsetPosition(OWN, 0, metres);
    others[id] = {
      navigation: {
        position: leaf({ latitude: at.lat, longitude: at.lon }),
      },
    };
  };
  const camera = (id: string) => ({
    id,
    backend: "dahua",
    address: "10.0.0.9",
    user: "admin",
    password: "hunter2",
    homePreset: "3",
  });
  const { settings } = mergeSettings({
    cameras: [{ ...camera("mast"), ...over.mast }, camera("stern")],
    ...over.settings,
    resumeTracking: over.resumeTracking ?? false,
  });
  const drivers = new Map<string, FakeDriver>();
  const published: TrackerSnapshot[] = [];
  const saved: { id: string; on: boolean }[] = [];
  const lookoutSaved: { id: string; on: boolean }[] = [];
  const manager = new SessionManager({
    settings,
    data,
    createDriver: (c) => {
      const d = new FakeDriver();
      d.sirenModel = over.sirenModel ?? true;
      d.lightModel = over.lightModel ?? true;
      d.speakerModel = over.speakerModel ?? true;
      drivers.set(c.id, d);
      return d;
    },
    publish: (s) => published.push(s),
    now: over.now ?? (() => NOW),
    phrases: over.phrases ?? PHRASES,
    fragments: over.fragments ?? {
      audio: () => Promise.resolve(Buffer.alloc(100)),
    },
    autoRun: false,
    ...(over.store && { store: over.store }),
    ...(over.captionStore && { captionStore: over.captionStore }),
    ...(over.viewStore && { viewStore: over.viewStore }),
    ...(over.waypoints && { waypoints: over.waypoints }),
    ...(over.pictureDir && { pictureDir: over.pictureDir }),
    ...(over.videoDir && { videoDir: over.videoDir }),
    ...(over.videoSpawn && { videoSpawn: over.videoSpawn }),
    // The test machine's disk must not matter.
    freeBytes: () => Promise.resolve(1e12),
    ...(over.onProblem && { onProblem: over.onProblem }),
    saveFollow: (c) => {
      saved.push({ id: c.id, on: c.followClosest === true });
      lookoutSaved.push({ id: c.id, on: c.lookout === true });
    },
  });
  /** Raise or change a collision alert, in the Collision Alerts shape. */
  const raise = (
    id: string,
    state = "alarm",
    extra: { tcpa?: number; acknowledged?: boolean } = {},
  ) => {
    alerts[id] = leaf({
      state,
      data: { targetRef: `vessels.${id}`, tcpa: extra.tcpa ?? 120 },
      status: { acknowledged: extra.acknowledged ?? false, silenced: false },
    });
  };
  /** Own speed over ground (m/s) and `environment.mode`, as other sensors report. */
  const own = (sog?: number, mode?: string, heading?: number) => {
    const self = others["urn:mrn:imo:mmsi:111111111"] as {
      navigation: Record<string, unknown>;
      environment?: unknown;
    };
    if (sog !== undefined) self.navigation.speedOverGround = leaf(sog);
    if (mode !== undefined) self.environment = { mode: leaf(mode) };
    if (heading !== undefined) {
      self.navigation.headingTrue = leaf((heading * Math.PI) / 180);
    }
  };
  /** Raise a man-overboard alarm, this far east of own ship (or without a position). */
  const raiseMob = (id = "mob-1", eastMetres?: number, state = "emergency") => {
    const at =
      eastMetres === undefined ? undefined : offsetPosition(OWN, 0, eastMetres);
    mobs[id] = leaf({
      state,
      message: "Man overboard",
      ...(at && { position: { latitude: at.lat, longitude: at.lon } }),
    });
  };
  const clearMob = (id = "mob-1") => {
    mobs[id] = leaf({ state: "normal" });
  };
  /** At anchor: `navigation.state`, or the anchor position of an anchor alarm. */
  const anchor = (how: "state" | "position" | "off" = "state") => {
    const self = others["urn:mrn:imo:mmsi:111111111"] as {
      navigation: Record<string, unknown>;
    };
    delete self.navigation.state;
    delete self.navigation.anchor;
    if (how === "state") self.navigation.state = leaf("anchored");
    if (how === "position") {
      self.navigation.anchor = {
        position: leaf({ latitude: OWN.lat, longitude: OWN.lon }),
      };
    }
  };
  const clear = (id: string) => {
    alerts[id] = leaf({ state: "normal" });
  };
  /** Make own position and heading current, as live sensors would. */
  const renew = (now: number) => {
    // Other vessels' positions too, so long tests do not turn them stale.
    for (const vessel of Object.values(others)) {
      const position = (
        vessel as { navigation?: { position?: { timestamp?: string } } }
      ).navigation?.position;
      if (position) position.timestamp = new Date(now).toISOString();
    }
    for (const path of ["navigation.position", "navigation.headingTrue"]) {
      (data.getSelfPath(path) as { timestamp: string }).timestamp = new Date(
        now,
      ).toISOString();
    }
  };
  return {
    manager,
    drivers,
    published,
    saved,
    lookoutSaved,
    raise,
    raiseMob,
    clearMob,
    clear,
    place,
    own,
    anchor,
    renew,
  };
}
