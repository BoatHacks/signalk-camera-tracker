import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DahuaDriver,
  zoomToArg,
  argToZoom,
} from "../../src/camera/dahua-driver.js";
import { startFakeDahua, type FakeDahua } from "../helpers/fake-dahua.js";
import type { CameraConfig } from "../../src/types.js";

let fake: FakeDahua;
let driver: DahuaDriver;

function config(over: Partial<CameraConfig> = {}): CameraConfig {
  return {
    id: "mast",
    name: "Mast",
    backend: "dahua",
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
    ...over,
  };
}

const last = () => fake.requests[fake.requests.length - 1] ?? "";
const ptz = () =>
  fake.requests.filter(
    (r) => r.includes("action=start") || r.includes("action=stop"),
  );

beforeEach(async () => {
  fake = await startFakeDahua("tester", "s3cret");
  driver = new DahuaDriver(config(), { timeoutMs: 1000 });
});
afterEach(async () => {
  driver.close();
  await fake.close();
});

describe("zoom table", () => {
  it("maps magnification to the PositionABS argument and back", () => {
    expect(zoomToArg(1)).toBe(1);
    expect(zoomToArg(1.67)).toBeCloseTo(32, 0);
    expect(zoomToArg(2.4)).toBeCloseTo(64, 0);
    expect(zoomToArg(3.95)).toBe(128);
    expect(argToZoom(64)).toBeCloseTo(2.4, 5);
    expect(argToZoom(1)).toBe(1);
  });

  it("clamps outside the table and interpolates between points", () => {
    expect(zoomToArg(0.5)).toBe(1);
    expect(zoomToArg(10)).toBe(128);
    const mid = zoomToArg(2);
    expect(mid).toBeGreaterThan(32);
    expect(mid).toBeLessThan(64);
    // Round trip.
    expect(argToZoom(zoomToArg(2.2))).toBeCloseTo(2.2, 1);
  });
});

describe("caps", () => {
  it("reads pan and tilt limits from the camera and reports true feedback", async () => {
    const caps = await driver.caps();
    expect(caps.limits).toMatchObject({
      panMin: 0,
      panMax: 355,
      tiltMin: -15,
      tiltMax: 90,
      zoomMin: 1,
      hfovWide: 60,
    });
    expect(caps.limits.zoomMax).toBeCloseTo(3.95, 2);
    expect(caps.feedback).toBe("true");
    expect(caps.presets).toBe(true);
  });

  it("takes the wide field of view from the config", async () => {
    const d = new DahuaDriver(config({ hfovWide: 98 }), { timeoutMs: 1000 });
    expect((await d.caps()).limits.hfovWide).toBe(98);
    d.close();
  });

  it("is read once and cached", async () => {
    await driver.caps();
    await driver.caps();
    expect(
      fake.requests.filter((r) => r.includes("getCurrentProtocolCaps")),
    ).toHaveLength(1);
  });
});

describe("pose", () => {
  it("reads pan, tilt, zoom magnification and motion state", async () => {
    const p = await driver.pose();
    expect(p).toEqual({ pan: 135.53, tilt: 88.82, zoom: 1, moving: false });
  });

  it("reports motion and a zoomed lens", async () => {
    fake.setStatus(
      "status.Postion[0]=10.5\nstatus.Postion[1]=-3\nstatus.ZoomValue=240\nstatus.MoveStatus=Moving\n",
    );
    expect(await driver.pose()).toEqual({
      pan: 10.5,
      tilt: -3,
      zoom: 2.4,
      moving: true,
    });
  });

  it("rejects an unparsable status as a protocol error", async () => {
    fake.setStatus("garbage");
    await expect(driver.pose()).rejects.toMatchObject({ code: "protocol" });
  });
});

describe("moves", () => {
  it("sends an absolute move with pan, tilt and the mapped zoom argument", async () => {
    await driver.moveAbsolute({ pan: 120.25, tilt: 12.5, zoom: 2.4 });
    const url = new URL(`http://x${last()}`);
    expect(url.pathname).toBe("/cgi-bin/ptz.cgi");
    expect(url.searchParams.get("code")).toBe("PositionABS");
    expect(url.searchParams.get("arg1")).toBe("120.25");
    expect(url.searchParams.get("arg2")).toBe("12.5");
    expect(Number(url.searchParams.get("arg3"))).toBeCloseTo(64, 0);
  });

  it("keeps the current zoom when none is given", async () => {
    fake.setStatus(
      "status.Postion[0]=1\nstatus.Postion[1]=2\nstatus.ZoomValue=240\nstatus.MoveStatus=Idle\n",
    );
    await driver.moveAbsolute({ pan: 10, tilt: 10 });
    expect(
      Number(new URL(`http://x${last()}`).searchParams.get("arg3")),
    ).toBeCloseTo(64, 0);
  });

  it("refuses a move outside the camera's limits", async () => {
    await expect(driver.moveAbsolute({ pan: 357, tilt: 0 })).rejects.toThrow(
      /limit/i,
    );
    await expect(driver.moveAbsolute({ pan: 10, tilt: 120 })).rejects.toThrow(
      /limit/i,
    );
    await expect(
      driver.moveAbsolute({ pan: Number.NaN, tilt: 0 }),
    ).rejects.toThrow();
    expect(ptz()).toHaveLength(0);
  });

  it("goes to a preset", async () => {
    await driver.gotoPreset("3");
    const url = new URL(`http://x${last()}`);
    expect(url.searchParams.get("code")).toBe("GotoPreset");
    expect(url.searchParams.get("arg2")).toBe("3");
  });

  it("rejects an invalid preset token", async () => {
    await expect(driver.gotoPreset("abc")).rejects.toThrow();
    await expect(driver.gotoPreset("0")).rejects.toThrow();
  });
});

describe("velocity", () => {
  const code = (i: number) => new URL(`http://x${ptz()[i]!}`).searchParams;

  it("maps directions: Left raises pan, Down raises tilt", async () => {
    await driver.moveVelocity({ pan: 1, tilt: 0 });
    expect(code(0).get("code")).toBe("Left");
    expect(code(0).get("action")).toBe("start");
    await driver.moveVelocity({ pan: -1, tilt: 0 });
    // A change of direction stops the old move first.
    expect(code(1).get("action")).toBe("stop");
    expect(code(2).get("code")).toBe("Right");
    await driver.moveVelocity({ pan: 0.5, tilt: -0.5 });
    expect(code(4).get("code")).toBe("LeftUp");
    await driver.moveVelocity({ pan: -0.5, tilt: 0.5 });
    expect(code(6).get("code")).toBe("RightDown");
  });

  it("scales the speed to the camera's 1..8 levels", async () => {
    await driver.moveVelocity({ pan: 1, tilt: 0 });
    expect(code(0).get("arg2")).toBe("8");
    await driver.moveVelocity({ pan: 0.25, tilt: 0 });
    // Same direction: no stop needed, the speed is just restarted.
    const params = new URL(`http://x${ptz().at(-1)!}`).searchParams;
    expect(params.get("arg2")).toBe("2");
  });

  it("stops when the velocity is zero and does nothing when already stopped", async () => {
    await driver.moveVelocity({ pan: 1, tilt: 0 });
    await driver.moveVelocity({ pan: 0, tilt: 0 });
    expect(new URL(`http://x${ptz().at(-1)!}`).searchParams.get("action")).toBe(
      "stop",
    );
    const n = ptz().length;
    await driver.moveVelocity({ pan: 0, tilt: 0 });
    expect(ptz()).toHaveLength(n);
  });

  it("stop() always sends a stop", async () => {
    await driver.stop();
    expect(new URL(`http://x${ptz().at(-1)!}`).searchParams.get("action")).toBe(
      "stop",
    );
  });
});

describe("errors and snapshot", () => {
  it("turns an HTTP error into an http CameraError", async () => {
    fake.failNext(500);
    await expect(driver.pose()).rejects.toMatchObject({ code: "http" });
  });

  it("times out on a slow camera", async () => {
    fake.delayNext(1500);
    await expect(driver.pose()).rejects.toMatchObject({ code: "timeout" });
  });

  it("fetches a snapshot", async () => {
    const s = await driver.snapshot();
    expect(s.contentType).toBe("image/jpeg");
    expect(s.data.length).toBeGreaterThan(0);
  });

  it("reports a wrong password as an auth error", async () => {
    const d = new DahuaDriver(config({ password: "nope" }), {
      timeoutMs: 1000,
    });
    await expect(d.pose()).rejects.toMatchObject({ code: "auth" });
    d.close();
  });
});

describe("commands while a move is in flight", () => {
  const sent = (code: string) =>
    fake.requests.filter((r) => r.includes(`code=${code}`)).length;
  const waitFor = async (what: () => boolean) => {
    for (let i = 0; i < 200 && !what(); i++)
      await new Promise((r) => setTimeout(r, 5));
    expect(what()).toBe(true);
  };

  it("answers status queries without waiting for the move", async () => {
    await driver.caps();
    fake.delayNext(300);
    let done = false;
    const move = driver
      .moveAbsolute({ pan: 10, tilt: 10, zoom: 1 })
      .then(() => (done = true));
    await waitFor(() => sent("PositionABS") === 1);
    await driver.pose();
    expect(done).toBe(false);
    await move;
  });

  it("sends stop at once and drops moves still queued", async () => {
    await driver.caps();
    fake.delayNext(300);
    const first = driver.moveAbsolute({ pan: 10, tilt: 10, zoom: 1 });
    await waitFor(() => sent("PositionABS") === 1);
    const second = driver.moveAbsolute({ pan: 20, tilt: 10, zoom: 1 });
    let done = false;
    void first.then(() => (done = true));
    await driver.stop();
    expect(done).toBe(false);
    await Promise.all([first, second]);
    expect(sent("PositionABS")).toBe(1);
  });

  it("allows a move to take longer than a query", async () => {
    const d = new DahuaDriver(config(), {
      timeoutMs: 100,
      moveTimeoutMs: 2000,
    });
    await d.caps();
    fake.delayNext(300);
    await expect(
      d.moveAbsolute({ pan: 10, tilt: 10, zoom: 1 }),
    ).resolves.toBeUndefined();
    d.close();
  });

  it("asks for large slews to be split into steps", async () => {
    expect((await driver.caps()).maxStepDegrees).toBe(30);
  });
});

describe("siren", () => {
  const camera = (address: string) =>
    new DahuaDriver({
      id: "a",
      name: "a",
      backend: "dahua",
      address,
      user: "tester",
      password: "s3cret",
      mounting: {
        offsetX: 0,
        offsetY: 0,
        panZero: 0,
        panSign: 1,
        orientation: "upright",
      },
    });

  it("is offered only on a model known to have one", async () => {
    const fake = await startFakeDahua();
    expect(await camera(fake.address).hasSiren()).toBe(true);
    fake.setModel("DH-SD49225XA-HNR");
    expect(await camera(fake.address).hasSiren()).toBe(false);
    await fake.close();
  });

  it("is switched on and off", async () => {
    const fake = await startFakeDahua();
    const driver = camera(fake.address);
    await Promise.all([driver.siren(true), driver.siren(false)]);
    const call = (io: number) =>
      `/cgi-bin/coaxialControlIO.cgi?action=control&channel=1&info[0].Type=2&info[0].IO=${io}&info[0].TriggerMode=2`;
    expect(fake.requests).toEqual([call(1), call(2)]);
    await fake.close();
  });
});

describe("info", () => {
  it("knows the reference camera's lens from its datasheet", async () => {
    expect(await driver.info()).toEqual({
      make: "Dahua",
      model: "DH-SD3C405DB-GNY-A-PV",
      lens: { wideMm: 2.7, teleMm: 13.5, wideF: 1.6, teleF: 3 },
    });
  });

  it("claims no lens for a model it does not know", async () => {
    fake.setModel("DH-OTHER");
    expect(await driver.info()).toEqual({ make: "Dahua", model: "DH-OTHER" });
  });
});

describe("restartPtz", () => {
  it("logs in and restarts the drive, never restoring defaults", async () => {
    await driver.restartPtz();
    expect(fake.rpc).toEqual([
      "global.login",
      "global.login",
      "ptz.factory.instance",
      "ptz.restartPtz",
      "global.logout",
    ]);
  });

  it("reports a refused login", async () => {
    const d = new DahuaDriver(config({ password: "nope" }), {
      timeoutMs: 1000,
    });
    await expect(d.restartPtz()).rejects.toMatchObject({ code: "auth" });
    expect(fake.rpc).not.toContain("ptz.restartPtz");
  });
});

describe("caption", () => {
  const sent = () =>
    fake.requests
      .filter((r) => r.includes("setConfig"))
      .map((r) => Object.fromEntries(new URLSearchParams(r.split("?")[1])));
  const title = "VideoWidget[0].CustomTitle[1]";
  const size = "VideoWidget[0].FontSize";

  it("writes the lines in the small or the camera's own font size", async () => {
    const memo = await driver.captionPrepare();
    await driver.caption({ lines: ["A & B", "two|"], small: true }, memo);
    await driver.caption({ lines: ["Alert 045°"], small: false }, memo);
    // Size first, in its own request: the camera draws text on arrival.
    expect(sent()).toEqual([
      { action: "setConfig", [size]: "32" },
      expect.objectContaining({
        [`${title}.Text`]: "A & B|two ",
        [`${title}.EncodeBlend`]: "true",
      }),
      { action: "setConfig", [size]: "10" },
      expect.objectContaining({ [`${title}.Text`]: "Alert 045°" }),
    ]);
  });

  it("puts the camera's settings back", async () => {
    const memo = await driver.captionPrepare();
    await driver.caption(undefined, memo);
    expect(sent()).toEqual([
      { action: "setConfig", [size]: "10" },
      expect.objectContaining({
        [`${title}.Text`]: " ",
        [`${title}.EncodeBlend`]: "false",
        [`${title}.Rect[0]`]: "5321",
        [`${title}.TextAlign`]: "2",
      }),
    ]);
  });
});
