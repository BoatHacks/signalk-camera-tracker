import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tracker, type TrackerSnapshot } from "../../src/tracker/tracker.js";
import { PoseSource } from "../../src/pose/pose-source.js";
import { TargetSource } from "../../src/targets/target-source.js";
import { SCHEMA_DEFAULTS } from "../../src/config.js";
import { CameraError } from "../../src/camera/driver.js";
import { offsetPosition } from "../../src/geometry/earth.js";
import { rad } from "../../src/geometry/angles.js";
import { FakeDriver } from "../helpers/fake-driver.js";
import { fakeData, leaf, NOW } from "../helpers/fake-data.js";
import type { DataApi } from "../../src/signalk.js";
import type { CameraConfig } from "../../src/types.js";

const SELF = "urn:mrn:imo:mmsi:111111111";
const SHIP = "urn:mrn:imo:mmsi:244060000";
const OWN = { lat: 40.6, lon: 0.6 };

const camera: CameraConfig = {
  id: "mast",
  name: "Mast",
  backend: "dahua",
  address: "x",
  user: "u",
  password: "p",
  homePreset: "3",
  mounting: {
    offsetX: 0,
    offsetY: 0,
    panZero: 100,
    panSign: 1,
    orientation: "upright",
    height: 15,
  },
};

let clock = NOW;
let driver: FakeDriver;
let shipPos: { latitude: number; longitude: number };
let shipLost = false;
let tree: Record<string, unknown>;
let snaps: TrackerSnapshot[];

function build(over: Partial<CameraConfig> = {}, autoRun = false) {
  // Reads the current `tree` on every call, since tests replace it as time passes.
  const data: DataApi = {
    selfContext: `vessels.${SELF}`,
    getPath: (p) => fakeData(tree, `vessels.${SELF}`).getPath(p),
    getSelfPath: (p) => fakeData(tree, `vessels.${SELF}`).getSelfPath(p),
  };
  const settings = SCHEMA_DEFAULTS;
  return new Tracker({
    autoRun,
    camera: { ...camera, ...over },
    driver,
    pose: new PoseSource(data, settings),
    targets: new TargetSource(data, settings),
    settings,
    now: () => clock,
    onChange: (s) => snaps.push(s),
  });
}

function refresh() {
  // Keep the boat's data fresh relative to the (advancing) clock.
  const fresh = (v: unknown) => ({
    ...leaf(v),
    timestamp: new Date(clock).toISOString(),
  });
  tree = {
    vessels: {
      [SELF]: {
        navigation: {
          position: fresh({ latitude: OWN.lat, longitude: OWN.lon }),
          headingTrue: fresh(rad(90)),
        },
      },
      [SHIP]: {
        mmsi: "244060000",
        name: "Sea Wolf",
        navigation: { position: shipLost ? leaf(null) : fresh(shipPos) },
        design: { length: fresh({ overall: 20 }) },
      },
    },
  };
}

/** Advance time and refresh all sensor data so it stays fresh. */
function advance(seconds: number, keepFresh = true) {
  clock += seconds * 1000;
  if (keepFresh) refresh();
}

beforeEach(() => {
  clock = NOW;
  driver = new FakeDriver();
  snaps = [];
  const p = offsetPosition(OWN, 0, 1000); // 1 km east; boat heads east, so dead ahead
  shipPos = { latitude: p.lat, longitude: p.lon };
  shipLost = false;
  refresh();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("acquisition and tracking", () => {
  it("commands the camera to the aim, then reports tracking once it arrives", async () => {
    const t = build();
    expect(t.snapshot().state).toBe("idle");
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    expect(driver.absolute).toHaveLength(1);
    expect(driver.absolute[0]!.pan).toBeCloseTo(100, 0); // panZero + 0
    expect(driver.absolute[0]!.tilt).toBeCloseTo(0.86, 1);
    expect(t.snapshot().state).toBe("acquiring");
    await t.tick();
    expect(t.snapshot().state).toBe("tracking");
    expect(t.snapshot().target?.label).toBe("Sea Wolf");
    expect(t.snapshot().aim?.reachable).toBe(true);
    expect(t.snapshot().hfov).toBeGreaterThan(0);
    expect(t.snapshot().hfov).toBeLessThan(60);
  });

  it("does not re-command for a change inside the dead-band", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    await t.tick();
    const n = driver.absolute.length;
    // 3 m sideways at 1 km is about 0.17 degrees, below the minimum dead-band.
    const p = offsetPosition(OWN, 3, 1000);
    shipPos = { latitude: p.lat, longitude: p.lon };
    advance(1);
    await t.tick();
    expect(driver.absolute).toHaveLength(n);
  });

  it("re-commands when the target moves beyond the dead-band", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    await t.tick();
    const n = driver.absolute.length;
    const p = offsetPosition(OWN, 200, 1000); // about 11 degrees of pan
    shipPos = { latitude: p.lat, longitude: p.lon };
    advance(1);
    await t.tick();
    expect(driver.absolute).toHaveLength(n + 1);
    expect(driver.absolute.at(-1)!.pan).toBeLessThan(95); // target now to port of the bow
    expect(t.snapshot().state).toBe("tracking");
  });

  it("zooms for a distant target and re-commands on a large zoom change", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    const z1 = driver.absolute[0]!.zoom!;
    expect(z1).toBeGreaterThan(1);
    const p = offsetPosition(OWN, 0, 150);
    shipPos = { latitude: p.lat, longitude: p.lon };
    advance(1);
    await t.tick();
    expect(driver.absolute.at(-1)!.zoom!).toBeLessThan(z1);
  });

  it("restarts cleanly with a new target", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    await t.start({ kind: "position", lat: OWN.lat, lon: OWN.lon + 0.02 });
    expect(t.snapshot().state).toBe("acquiring");
    await t.tick();
    expect(t.snapshot().target?.kind).toBe("position");
    expect(driver.absolute.length).toBeGreaterThan(1);
  });
});

describe("reachability", () => {
  it("holds at the clamped pose in the dead zone and resumes when reachable", async () => {
    const t = build({ mounting: { ...camera.mounting, panZero: 358 } });
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    expect(t.snapshot().state).toBe("out-of-range");
    expect(t.snapshot().aim?.reason).toBe("pan-dead-zone");
    expect(driver.absolute[0]!.pan).toBeLessThanOrEqual(355);
    // Target moves so the bearing is reachable again.
    const p = offsetPosition(OWN, -1000, 1000);
    shipPos = { latitude: p.lat, longitude: p.lon };
    advance(1);
    await t.tick();
    await t.tick();
    expect(t.snapshot().state).toBe("tracking");
  });
});

describe("loss of data", () => {
  it("stops with an error when heading goes stale, and resumes when it returns", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    driver.commands.length = 0;
    advance(20, false); // sensors stop updating
    await t.tick();
    expect(t.snapshot().state).toBe("error");
    expect(t.snapshot().error).toMatch(/heading/);
    expect(driver.commands).toContain("stop");
    refresh();
    await t.tick();
    expect(["acquiring", "tracking"]).toContain(t.snapshot().state);
    expect(t.snapshot().error).toBeUndefined();
  });

  it("holds when the target is lost, then returns to the home preset and goes idle", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    await t.tick();
    const before = driver.absolute.length;
    shipLost = true;
    advance(5);
    await t.tick();
    expect(t.snapshot().state).toBe("lost");
    expect(t.snapshot().error).toBeUndefined();
    expect(driver.absolute).toHaveLength(before);
    advance(30); // still within the 60 s timeout
    await t.tick();
    expect(t.snapshot().state).toBe("lost");
    advance(40);
    await t.tick();
    expect(driver.commands).toContain("preset:3");
    expect(t.snapshot().state).toBe("idle");
  });

  it("goes idle without a preset when none is configured", async () => {
    const t = build({ homePreset: undefined });
    await t.start({ kind: "ais", id: "999" });
    await t.tick();
    expect(t.snapshot().state).toBe("lost");
    advance(70);
    await t.tick();
    expect(t.snapshot().state).toBe("idle");
    expect(driver.commands.some((c) => c.startsWith("preset"))).toBe(false);
  });
});

describe("camera trouble", () => {
  it("reports a camera error and recovers on the next tick", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    driver.failMove = new CameraError("timeout", "camera did not answer");
    await t.tick();
    expect(t.snapshot().state).toBe("error");
    expect(t.snapshot().error).toMatch(/camera/);
    await t.tick();
    expect(t.snapshot().state).toBe("acquiring");
    expect(t.snapshot().error).toBeUndefined();
  });

  it("re-commands a camera that did not obey the first move", async () => {
    const t = build();
    driver.ignoreMoves = true;
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    expect(driver.absolute).toHaveLength(1);
    advance(4);
    await t.tick();
    expect(driver.absolute).toHaveLength(2);
    expect(t.snapshot().state).toBe("acquiring");
  });

  it("falls back to estimated slew time when the driver has no true feedback", async () => {
    driver.capsValue = { ...driver.capsValue, feedback: "commanded" };
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    expect(t.snapshot().state).toBe("acquiring");
    advance(20);
    await t.tick();
    expect(t.snapshot().state).toBe("tracking");
  });

  it("reports an error when no camera height is known", async () => {
    const m = { ...camera.mounting };
    delete m.height;
    const t = build({ mounting: m });
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    expect(t.snapshot().state).toBe("error");
    expect(t.snapshot().error).toMatch(/height/);
  });
});

describe("user control", () => {
  it("stop() stops the camera and returns to idle", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    await t.stop();
    expect(t.snapshot().state).toBe("idle");
    expect(driver.commands.at(-1)).toBe("stop");
    const n = driver.commands.length;
    await t.tick();
    expect(driver.commands).toHaveLength(n);
  });

  it("home() stops tracking and goes to the home preset", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    await t.home();
    expect(t.snapshot().state).toBe("idle");
    expect(driver.commands).toContain("preset:3");
  });

  it("dispose() stops the camera and the timers", async () => {
    vi.useFakeTimers();
    const t = build({}, true);
    await t.start({ kind: "ais", id: SHIP });
    t.dispose();
    expect(driver.commands).toContain("stop");
    const n = driver.absolute.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(driver.absolute).toHaveLength(n);
  });

  it("notifies listeners about state changes", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    await t.tick();
    expect(snaps.map((s) => s.state)).toEqual(
      expect.arrayContaining(["acquiring", "tracking"]),
    );
  });
});

describe("scheduling", () => {
  it("runs the control loop at the tick rate and never overlaps ticks", async () => {
    vi.useFakeTimers();
    let release: () => void = () => {};
    const t = build({}, true);
    await t.start({ kind: "ais", id: SHIP });
    driver.hang = new Promise<void>((r) => {
      release = r;
    });
    await vi.advanceTimersByTimeAsync(1000); // 4 ticks scheduled, only one may run
    expect(driver.commands.filter((c) => c === "abs")).toHaveLength(0);
    driver.hang = undefined;
    release();
    await vi.advanceTimersByTimeAsync(600);
    t.dispose();
    expect(
      driver.commands.filter((c) => c === "abs").length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("stops the camera if a control step hangs longer than the watchdog", async () => {
    vi.useFakeTimers();
    const t = build({}, true);
    await t.start({ kind: "ais", id: SHIP });
    driver.hang = new Promise<void>(() => {});
    await vi.advanceTimersByTimeAsync(8000);
    expect(driver.commands).toContain("stop");
    expect(t.snapshot().state).toBe("error");
    expect(t.snapshot().error).toMatch(/stalled/);
    t.dispose();
  });
});

function gate() {
  let open: () => void = () => {};
  const wait = new Promise<void>((r) => {
    open = r;
  });
  return { wait, open };
}
const settle = () => new Promise((r) => setImmediate(r));

describe("moves that take a while", () => {
  it("sends nothing new until the move in flight has finished", async () => {
    const t = build();
    const g = gate();
    driver.moveHang = g.wait;
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    const p = offsetPosition(OWN, 200, 1000);
    shipPos = { latitude: p.lat, longitude: p.lon };
    advance(1);
    await t.tick();
    expect(driver.absolute).toHaveLength(1);
    expect(t.snapshot().state).toBe("acquiring");
    driver.moveHang = undefined;
    g.open();
    await settle();
    await t.tick();
    expect(driver.absolute).toHaveLength(2);
  });

  it("reports a move that fails later", async () => {
    const t = build();
    const g = gate();
    driver.moveHang = g.wait;
    driver.moveHangError = new CameraError("timeout", "camera did not answer");
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    g.open();
    await settle();
    driver.moveHang = undefined;
    driver.moveHangError = undefined;
    await t.tick();
    expect(t.snapshot().state).toBe("error");
    expect(t.snapshot().error).toMatch(/camera/);
    await t.tick();
    expect(t.snapshot().state).toBe("acquiring");
  });

  it("does not move the camera if stopped while a step was under way", async () => {
    const t = build();
    const g = gate();
    driver.hang = g.wait;
    await t.start({ kind: "ais", id: SHIP });
    const tick = t.tick();
    await t.stop();
    driver.hang = undefined;
    g.open();
    await tick;
    expect(driver.absolute).toHaveLength(0);
    expect(t.snapshot().state).toBe("idle");
  });

  it("splits a large slew into steps and reports tracking only at the end", async () => {
    driver.capsValue = { ...driver.capsValue, maxStepDegrees: 30 };
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    const states: string[] = [];
    for (let i = 0; i < 6; i++) {
      await t.tick();
      states.push(t.snapshot().state);
    }
    expect(driver.absolute.map((a) => Math.round(a.pan))).toEqual([
      30, 60, 90, 100,
    ]);
    expect(states.slice(0, 4).every((s) => s === "acquiring")).toBe(true);
    expect(states[4]).toBe("tracking");
  });
});

describe("camera errors and roll/pitch", () => {
  it("stops the camera when it fails while being tracked", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    driver.commands = [];
    driver.failNext = new CameraError("timeout", "camera did not answer");
    await t.tick(); // the position read fails
    expect(t.snapshot().state).toBe("error");
    expect(driver.commands).toEqual(["stop"]);
  });

  it("says whether roll and pitch are being corrected", async () => {
    const t = build();
    await t.start({ kind: "ais", id: SHIP });
    await t.tick();
    expect(t.snapshot().attitude).toBe("missing");
    const self = (tree.vessels as Record<string, Record<string, unknown>>)[
      SELF
    ]!;
    const navigation = self.navigation as Record<string, unknown>;
    navigation.attitude = {
      ...leaf({ roll: 0, pitch: 0 }),
      timestamp: new Date(clock).toISOString(),
    };
    await t.tick();
    expect(t.snapshot().attitude).toBe("ok");
    expect(snaps.at(-1)!.attitude).toBe("ok");
    await t.stop();
    expect(t.snapshot().attitude).toBeUndefined();
  });
});
