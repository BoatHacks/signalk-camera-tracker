import { afterAll, describe, expect, it } from "vitest";
import { DahuaDriver } from "../../src/camera/dahua-driver.js";
import { OnvifDriver } from "../../src/camera/onvif-driver.js";
import { SCHEMA_DEFAULTS } from "../../src/config.js";
import { offsetPosition } from "../../src/geometry/earth.js";
import { PoseSource } from "../../src/pose/pose-source.js";
import { TargetSource } from "../../src/targets/target-source.js";
import { Tracker } from "../../src/tracker/tracker.js";
import type { CameraConfig } from "../../src/types.js";
import { boat, fakeData } from "../helpers/fake-data.js";

// Stop and slew behaviour, and ONVIF moves, against the reference camera. Same
// environment as dahua.hw.test.ts. The ONVIF mapping below is that camera's.

const enabled = process.env.CAMERA_HW === "1";
const config: CameraConfig = {
  id: "hw",
  name: "Hardware test camera",
  backend: "dahua",
  address: process.env.CAMERA_ADDRESS ?? "",
  user: process.env.CAMERA_USER ?? "",
  password: process.env.CAMERA_PASSWORD ?? "",
  mounting: {
    offsetX: 0,
    offsetY: 0,
    panZero: 0,
    panSign: 1,
    orientation: "upright",
    height: 15,
  },
  onvif: {
    panAtMin: 355,
    panAtMax: 0,
    tiltAtMin: 90,
    tiltAtMax: -15,
    zoomAtZero: 0.26,
    zoomMax: 3.95,
  },
};
const home = process.env.CAMERA_HOME_PRESET ?? "3";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!enabled)("camera behaviour on hardware", () => {
  // The native driver also serves as the independent witness for ONVIF.
  const dahua = new DahuaDriver(config, { timeoutMs: 6000 });

  const arrive = async (pan: number, tilt: number, ms = 20_000) => {
    const t0 = Date.now();
    let pose = await dahua.pose();
    while (
      Date.now() - t0 < ms &&
      (Math.abs(pose.pan - pan) > 1 || Math.abs(pose.tilt - tilt) > 1)
    ) {
      await sleep(250);
      pose = await dahua.pose();
    }
    return pose;
  };
  /** Wait until the position stops changing. */
  const still = async () => {
    let last = await dahua.pose();
    for (let i = 0; i < 80; i++) {
      await sleep(500);
      const next = await dahua.pose();
      if (next.pan === last.pan && next.tilt === last.tilt) return next;
      last = next;
    }
    throw new Error("camera did not come to rest");
  };

  /** Zoom travels far longer than pan and tilt, so wait for it separately. */
  const zoomStill = async () => {
    let last = (await dahua.pose()).zoom;
    let same = 0;
    for (let i = 0; i < 60 && same < 3; i++) {
      await sleep(1000);
      const next = (await dahua.pose()).zoom;
      same = next === last ? same + 1 : 0;
      last = next;
    }
    if (same < 3) throw new Error("zoom did not come to rest");
    return last;
  };

  afterAll(async () => {
    await dahua.stop().catch(() => undefined);
    await dahua.gotoPreset(home).catch(() => undefined);
    await still();
    expect(await zoomStill()).toBeCloseTo(1, 1);
    dahua.close();
  }, 90_000);

  it("answers during a move, and stop drops the move queued behind it", async () => {
    await dahua.moveAbsolute({ pan: 60, tilt: 30, zoom: 1 });
    await still();
    const first = dahua.moveAbsolute({ pan: 120, tilt: 30, zoom: 1 });
    await sleep(500);
    const t0 = Date.now();
    const during = await dahua.pose();
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(during.pan).toBeLessThan(119);
    const second = dahua.moveAbsolute({ pan: 200, tilt: 30, zoom: 1 });
    await dahua.stop();
    await Promise.all([first, second]);
    expect((await still()).pan).toBeCloseTo(120, 0);
  }, 60_000);

  const track = (bearingDegrees: number) => {
    const own = { lat: 40.6, lon: 0.6 };
    const data = fakeData(
      boat({
        navigation: {
          position: { value: { latitude: own.lat, longitude: own.lon } },
          headingTrue: { value: 0 },
        },
      }),
    );
    const bearing = (bearingDegrees * Math.PI) / 180;
    const mark = offsetPosition(
      own,
      1000 * Math.cos(bearing),
      1000 * Math.sin(bearing),
    );
    const tracker = new Tracker({
      camera: config,
      driver: dahua,
      pose: new PoseSource(data, SCHEMA_DEFAULTS),
      targets: new TargetSource(data, SCHEMA_DEFAULTS),
      settings: SCHEMA_DEFAULTS,
    });
    return {
      tracker,
      start: () =>
        tracker.start({ kind: "position", lat: mark.lat, lon: mark.lon }),
    };
  };

  it("slews to a far target in steps and reports tracking on arrival", async () => {
    await dahua.moveAbsolute({ pan: 60, tilt: 60, zoom: 1 });
    await still();
    const { tracker, start } = track(200);
    const t0 = Date.now();
    await start();
    while (
      tracker.snapshot().state !== "tracking" &&
      Date.now() - t0 < 25_000
    ) {
      await sleep(250);
    }
    const state = tracker.snapshot().state;
    const pose = await dahua.pose();
    await tracker.stop();
    console.log(`stepped slew of 140 deg took ${Date.now() - t0} ms`);
    expect(state).toBe("tracking");
    expect(pose.pan).toBeCloseTo(200, 0);
  }, 90_000);

  it("stops within one step when stopped during a long slew", async () => {
    await dahua.moveAbsolute({ pan: 40, tilt: 5, zoom: 1 });
    await still();
    const { tracker, start } = track(300);
    await start();
    await sleep(2000);
    const at = (await dahua.pose()).pan;
    const t0 = Date.now();
    await tracker.stop();
    console.log(`stop mid-slew returned after ${Date.now() - t0} ms`);
    const rest = await still();
    console.log(`pan ${at} at stop, came to rest at ${rest.pan}`);
    expect(rest.pan).toBeLessThan(at + 35);
    expect(rest.pan).toBeLessThan(290);
  }, 90_000);

  describe("ONVIF moves", () => {
    const onvif = new OnvifDriver(
      { ...config, backend: "onvif" },
      { timeoutMs: 8000 },
    );

    it("moves absolutely to the mapped position and zoom", async () => {
      await onvif.moveAbsolute({ pan: 100, tilt: 40, zoom: 2 });
      await arrive(100, 40);
      const pose = await still();
      const zoom = await zoomStill();
      console.log(
        `ONVIF absolute: pan ${pose.pan}, tilt ${pose.tilt}, zoom ${zoom}`,
      );
      expect(pose.pan).toBeCloseTo(100, 0);
      expect(pose.tilt).toBeCloseTo(40, 0);
      expect(Math.abs(zoom - 2)).toBeLessThan(0.2);
    }, 90_000);

    it("moves continuously towards a larger pan, and stops", async () => {
      const before = (await dahua.pose()).pan;
      await onvif.moveVelocity({ pan: 0.4, tilt: 0 });
      await sleep(1500);
      await onvif.stop();
      const rest = await still();
      console.log(`ONVIF continuous: pan ${before} -> ${rest.pan}`);
      expect(rest.pan).toBeGreaterThan(before + 3);
      expect(rest.pan).toBeLessThan(before + 60);
    }, 60_000);

    it("goes to a preset", async () => {
      await onvif.gotoPreset(home);
      await arrive(135.53, 88.82);
      expect((await still()).pan).toBeCloseTo(135.5, 0);
      onvif.close();
    }, 60_000);
  });
});
