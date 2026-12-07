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

export function makeManager(
  over: { resumeTracking?: boolean; store?: SessionStore } = {},
) {
  const ship = offsetPosition(OWN, 0, 1000);
  const data = fakeData({
    vessels: {
      "urn:mrn:imo:mmsi:111111111": {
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
    cameras: [camera("mast"), camera("stern")],
    resumeTracking: over.resumeTracking ?? false,
  });
  const drivers = new Map<string, FakeDriver>();
  const published: TrackerSnapshot[] = [];
  const manager = new SessionManager({
    settings,
    data,
    createDriver: (c) => {
      const d = new FakeDriver();
      drivers.set(c.id, d);
      return d;
    },
    publish: (s) => published.push(s),
    now: () => NOW,
    autoRun: false,
    ...(over.store && { store: over.store }),
  });
  return { manager, drivers, published };
}
