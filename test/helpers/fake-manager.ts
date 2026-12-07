import { mergeSettings } from "../../src/config.js";
import {
  SessionManager,
  type SessionStore,
} from "../../src/tracker/session-manager.js";
import { offsetPosition } from "../../src/geometry/earth.js";
import type { TrackerSnapshot } from "../../src/tracker/tracker.js";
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

export const OTHER = "urn:mrn:imo:mmsi:244060001";

export function makeManager(
  over: {
    resumeTracking?: boolean;
    store?: SessionStore;
    /** Extra settings for the camera "mast". */
    mast?: Record<string, unknown>;
    settings?: Record<string, unknown>;
    sirenModel?: boolean;
    now?: () => number;
    onProblem?: (cameraId: string, message: string) => void;
  } = {},
) {
  const ship = offsetPosition(OWN, 0, 1000);
  const alerts: Record<string, unknown> = {};
  const data = fakeData({
    vessels: {
      "urn:mrn:imo:mmsi:111111111": {
        notifications: { navigation: { closestApproach: alerts } },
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
    },
  });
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
  const manager = new SessionManager({
    settings,
    data,
    createDriver: (c) => {
      const d = new FakeDriver();
      d.sirenModel = over.sirenModel ?? true;
      drivers.set(c.id, d);
      return d;
    },
    publish: (s) => published.push(s),
    now: over.now ?? (() => NOW),
    autoRun: false,
    ...(over.store && { store: over.store }),
    ...(over.onProblem && { onProblem: over.onProblem }),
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
  const clear = (id: string) => {
    alerts[id] = leaf({ state: "normal" });
  };
  return { manager, drivers, published, raise, clear };
}
