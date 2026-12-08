import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OnvifDriver } from "../../src/camera/onvif-driver.js";
import { startFakeOnvif, type FakeOnvif } from "../helpers/fake-onvif.js";
import type { CameraConfig } from "../../src/types.js";

// The reference camera's mapping: x = 1 - 2*pan/355, y = 1 - 2*(tilt+15)/105.
const REFERENCE = {
  panAtMin: 355,
  panAtMax: 0,
  tiltAtMin: 90,
  tiltAtMax: -15,
  zoomAtZero: 0,
  zoomMax: 5,
};

let fake: FakeOnvif;
let clock = 0;

function config(over: Partial<CameraConfig> = {}): CameraConfig {
  return {
    id: "mast",
    name: "Mast",
    backend: "onvif",
    address: fake.address,
    user: "tester",
    password: "s3cret",
    mounting: {
      offsetX: 0,
      offsetY: 0,
      panZero: 0,
      panSign: 1,
      orientation: "upright",
    },
    onvif: REFERENCE,
    ...over,
  };
}
const make = (over: Partial<CameraConfig> = {}) =>
  new OnvifDriver(config(over), {
    timeoutMs: 1000,
    speedFraction: 0.5,
    now: () => clock,
  });

const lastCall = (action: string) =>
  fake.calls.filter((c) => c.action === action).at(-1);
const attr = (xml: string, tag: string, name: string) =>
  Number(new RegExp(`<tt:${tag}[^>]*\\b${name}="([^"]+)"`).exec(xml)?.[1]);

beforeEach(async () => {
  clock = Date.parse("2026-12-07T12:00:00Z");
  fake = await startFakeOnvif();
});
afterEach(async () => {
  await fake.close();
});

describe("connection", () => {
  it("stamps credentials with the camera's own clock", async () => {
    await make().pose();
    // The recorded camera time is 2026-12-07 11:20:11, not the local 12:00:00.
    expect(fake.lastCreated()).toBe("2026-12-07T11:20:11Z");
  });

  it("takes service paths and the profile from the camera", async () => {
    await make().pose();
    expect(lastCall("GetStatus")?.path).toBe("/onvif/ptz_service");
    expect(lastCall("GetStatus")?.body).toContain("MediaProfile00000");
  });

  it("uses the configured profile when there is one", async () => {
    await make({ profile: "Other" }).pose();
    expect(lastCall("GetStatus")?.body).toContain(">Other<");
  });

  it("reports a wrong password as an auth error", async () => {
    await expect(make({ password: "no" }).pose()).rejects.toMatchObject({
      code: "auth",
    });
  });
});

describe("capabilities", () => {
  it("takes limits from the mapping and does not claim true feedback", async () => {
    const caps = await make().caps();
    expect(caps.limits).toMatchObject({
      panMin: 0,
      panMax: 355,
      tiltMin: -15,
      tiltMax: 90,
      zoomMin: 1,
      zoomMax: 5,
    });
    expect(caps.feedback).toBe("commanded");
    expect(caps.maxStepDegrees).toBeUndefined();
    expect(caps.maxPanSpeed).toBeCloseTo(15, 5);
  });

  it("assumes a full-range camera without zoom when no mapping is set", async () => {
    const d = new OnvifDriver({ ...config(), onvif: {} }, { timeoutMs: 1000 });
    expect((await d.caps()).limits).toMatchObject({
      panMin: -180,
      panMax: 180,
      tiltMin: -90,
      tiltMax: 90,
      zoomMax: 1,
    });
  });
});

describe("pose and moves", () => {
  it("converts the reported position into camera degrees", async () => {
    const p = await make().pose();
    expect(p.pan).toBeCloseTo(135.53, 1);
    expect(p.tilt).toBeCloseTo(88.82, 1);
    expect(p.zoom).toBeCloseTo(1, 5); // recorded x = 0.2 at the widest setting
    expect(p.moving).toBe(false);
  });

  it("sends an absolute move in ONVIF units with the slew speed", async () => {
    await make().moveAbsolute({ pan: 0, tilt: -15, zoom: 3 });
    const body = lastCall("AbsoluteMove")!.body;
    expect(attr(body, "PanTilt", "x")).toBeCloseTo(1, 5);
    expect(attr(body, "PanTilt", "y")).toBeCloseTo(1, 5);
    expect(attr(body, "Zoom", "x")).toBeCloseTo(0.6, 5);
    expect(body).toContain("<tptz:Speed>");
  });

  it("counts zoom from 1x unless the camera is configured otherwise", async () => {
    const d = make({ onvif: { zoomMax: 5 } });
    await d.moveAbsolute({ pan: 0, tilt: 0, zoom: 3 });
    expect(attr(lastCall("AbsoluteMove")!.body, "Zoom", "x")).toBeCloseTo(
      0.5,
      5,
    );
  });

  it("reports the commanded pose without polling the camera afterwards", async () => {
    const d = make();
    await d.moveAbsolute({ pan: 100, tilt: 10 });
    const polls = fake.calls.filter((c) => c.action === "GetStatus").length;
    const during = await d.pose();
    expect(during).toMatchObject({ pan: 100, tilt: 10, moving: true });
    clock += 60_000;
    expect((await d.pose()).moving).toBe(false);
    expect(fake.calls.filter((c) => c.action === "GetStatus")).toHaveLength(
      polls,
    );
  });

  it("asks the camera again after a stop", async () => {
    const d = make();
    await d.moveAbsolute({ pan: 100, tilt: 10 });
    await d.stop();
    expect(lastCall("Stop")).toBeDefined();
    expect((await d.pose()).pan).toBeCloseTo(135.53, 1);
  });

  it("refuses a move outside the limits", async () => {
    await expect(
      make().moveAbsolute({ pan: 358, tilt: 0 }),
    ).rejects.toMatchObject({ code: "range" });
    expect(lastCall("AbsoluteMove")).toBeUndefined();
  });

  it("moves continuously in the direction of increasing degrees, and stops on zero", async () => {
    const d = make();
    await d.moveVelocity({ pan: 0.5, tilt: -1 });
    const body = lastCall("ContinuousMove")!.body;
    expect(attr(body, "PanTilt", "x")).toBeCloseTo(-0.5, 5);
    expect(attr(body, "PanTilt", "y")).toBeCloseTo(1, 5);
    await d.moveVelocity({ pan: 0, tilt: 0 });
    expect(lastCall("Stop")).toBeDefined();
  });

  it("goes to a preset and rejects a malformed token", async () => {
    const d = make();
    await d.gotoPreset("3");
    expect(lastCall("GotoPreset")!.body).toContain(
      "<tptz:PresetToken>3</tptz:PresetToken>",
    );
    await expect(d.gotoPreset("<x>")).rejects.toMatchObject({ code: "range" });
  });

  it("fetches a snapshot from the configured host, whatever host the camera names", async () => {
    const s = await make().snapshot();
    expect(s.contentType).toBe("image/jpeg");
    expect(s.data[0]).toBe(0xff);
  });
});

describe("caption", () => {
  const actions = () =>
    fake.calls.map((c) => c.action).filter((a) => a.endsWith("OSD"));

  it("creates text lines, updates them and removes them", async () => {
    const driver = make();
    let memo = await driver.captionPrepare();
    memo = await driver.caption({ lines: ["A <B>", "two"], small: true }, memo);
    expect(memo).toEqual({ tokens: "OSD1,OSD2" });
    expect(lastCall("CreateOSD")!.body).toContain("two");
    memo = await driver.caption({ lines: ["C & D"], small: true }, memo);
    expect(lastCall("SetOSD")!.body).toContain("C &amp; D");
    expect(memo).toEqual({ tokens: "OSD1" });
    memo = await driver.caption(undefined, memo);
    expect(memo).toEqual({});
    expect(actions()).toEqual([
      "CreateOSD",
      "CreateOSD",
      "SetOSD",
      "DeleteOSD",
      "DeleteOSD",
    ]);
  });
});
