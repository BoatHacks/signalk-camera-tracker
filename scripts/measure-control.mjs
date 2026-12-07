// Measures how a Dahua camera follows absolute and velocity commands, to choose
// the tracker's control style (docs/plans/m6-control-measurements.md).
// Usage: CAMERA_ADDRESS=<ip> CAMERA_USER=<user> CAMERA_PASSWORD=<pw> node scripts/measure-control.mjs
// Moves the camera and returns it to preset CAMERA_HOME_PRESET (default 3).
import { DigestClient } from "../dist/camera/digest-auth.js";

const { CAMERA_ADDRESS, CAMERA_USER, CAMERA_PASSWORD } = process.env;
const home = process.env.CAMERA_HOME_PRESET ?? "3";
if (!CAMERA_ADDRESS || !CAMERA_USER || !CAMERA_PASSWORD) {
  console.error("set CAMERA_ADDRESS, CAMERA_USER and CAMERA_PASSWORD");
  process.exit(1);
}
const c = new DigestClient(
  `http://${CAMERA_ADDRESS}`,
  CAMERA_USER,
  CAMERA_PASSWORD,
  6000,
);
const ptz = async (q) =>
  (await c.request(`/cgi-bin/ptz.cgi?${q}`)).body.toString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (t, k) =>
  Number(new RegExp(`${k.replace(/[[\]]/g, "\\$&")}=([-\\d.]+)`).exec(t)?.[1]);
async function pose() {
  const t0 = performance.now();
  const t = await ptz("action=getStatus&channel=1");
  return {
    pan: num(t, "status.Postion[0]"),
    tilt: num(t, "status.Postion[1]"),
    moving: /MoveStatus=(\w+)/.exec(t)?.[1] !== "Idle",
    t: performance.now(),
    rtt: performance.now() - t0,
  };
}
const abs = (pan, tilt, z = 1, a4 = 0) =>
  ptz(
    `action=start&channel=1&code=PositionABS&arg1=${pan}&arg2=${tilt}&arg3=${z}&arg4=${a4}`,
  );
async function settle() {
  await sleep(500);
  for (let i = 0; i < 200; i++) {
    if (!(await pose()).moving) return;
    await sleep(150);
  }
}
/** Command a move, then sample the pose until it arrives; returns a trace. */
async function trace(pan, tilt, a4 = 0, cap = 25000) {
  const start = await pose();
  const t0 = performance.now();
  await abs(pan, tilt, 1, a4);
  const cmdDone = performance.now() - t0;
  const samples = [];
  let firstMotion;
  while (performance.now() - t0 < cap) {
    const p = await pose();
    samples.push({ ms: p.t - t0, pan: p.pan, tilt: p.tilt, moving: p.moving });
    if (
      firstMotion === undefined &&
      Math.abs(p.pan - start.pan) + Math.abs(p.tilt - start.tilt) > 0.3
    )
      firstMotion = p.t - t0;
    if (
      Math.abs(p.pan - pan) < 0.3 &&
      Math.abs(p.tilt - tilt) < 0.3 &&
      !p.moving
    )
      return { cmdDone, firstMotion, arrival: p.t - t0, samples, start };
  }
  return { cmdDone, firstMotion, arrival: undefined, samples, start };
}
const r = (x) => (x === undefined ? "n/a" : x.toFixed(0));

try {
  const rtts = [];
  for (let i = 0; i < 10; i++) rtts.push((await pose()).rtt);
  console.log(
    `status round trip: median ${r(rtts.sort((a, b) => a - b)[5])} ms`,
  );

  await abs(100, 40);
  await settle();
  console.log(
    "\nE1 step responses (pan, tilt at zoom 1), times from command start:",
  );
  for (const [dp, dt] of [
    [1.5, 0],
    [5, 0],
    [15, 0],
    [30, 0],
    [60, 0],
    [0, 20],
    [30, 20],
  ]) {
    const out = [];
    for (let k = 0; k < 3; k++) {
      const from = await pose();
      const tp = from.pan + (k % 2 ? -dp : dp),
        tt = from.tilt + (dt ? (k % 2 ? -dt : dt) : 0);
      const res = await trace(tp, tt);
      await settle();
      out.push(
        `cmd ${r(res.cmdDone)} / first motion ${r(res.firstMotion)} / arrive ${r(res.arrival)}`,
      );
    }
    console.log(` step pan ${dp} tilt ${dt}: ${out.join("  |  ")}`);
  }

  console.log(
    "\nE2 the same 30 degree step, first 12 samples of a trace (ms: pan):",
  );
  const from = await pose();
  const res = await trace(from.pan + 30, from.tilt);
  console.log(
    "  " +
      res.samples
        .slice(0, 12)
        .map((s) => `${r(s.ms)}:${s.pan.toFixed(1)}${s.moving ? "m" : ""}`)
        .join("  "),
  );
  await settle();

  console.log(
    "\nE3 streaming small absolute steps (a slowly moving target), commanded vs actual:",
  );
  for (const [rate, stepDeg, label] of [
    [4, 0.4, "4 Hz, 1.6 deg/s"],
    [4, 1.5, "4 Hz, 6 deg/s"],
    [2, 3, "2 Hz, 6 deg/s"],
  ]) {
    await abs(100, 40);
    await settle();
    const lags = [];
    let cmd = 100;
    const tEnd = performance.now() + 6000;
    while (performance.now() < tEnd) {
      cmd += stepDeg;
      await abs(cmd, 40);
      await sleep(1000 / rate);
      lags.push(cmd - (await pose()).pan);
    }
    const mean = lags.reduce((a, b) => a + b, 0) / lags.length;
    console.log(
      ` ${label}: lag mean ${mean.toFixed(2)} deg, max ${Math.max(...lags).toFixed(2)} deg over ${lags.length} commands`,
    );
    await settle();
  }

  console.log(
    "\nE4 does PositionABS arg4 set the speed? 60 degree pan, arrival time:",
  );
  for (const a4 of [0, 1, 4, 8]) {
    await abs(60, 40);
    await settle();
    const res = await trace(120, 40, a4, 30000);
    await settle();
    console.log(` arg4=${a4}: arrive ${r(res.arrival)} ms`);
  }

  console.log(
    "\nE5 continuous Left at speed 8 then stop: motion starts after (ms):",
  );
  for (let k = 0; k < 3; k++) {
    await abs(100, 40);
    await settle();
    const s = await pose();
    const t0 = performance.now();
    await ptz("action=start&channel=1&code=Left&arg1=0&arg2=8&arg3=0");
    let first;
    while (performance.now() - t0 < 4000) {
      const p = await pose();
      if (Math.abs(p.pan - s.pan) > 0.3) {
        first = p.t - t0;
        break;
      }
    }
    await ptz("action=stop&channel=1&code=Left&arg1=0&arg2=0&arg3=0");
    console.log(` run ${k + 1}: first motion ${r(first)} ms`);
    await settle();
  }
} finally {
  await ptz(`action=stop&channel=1&code=Up&arg1=0&arg2=0&arg3=0`).catch(
    () => {},
  );
  await ptz(
    `action=start&channel=1&code=GotoPreset&arg1=0&arg2=${home}&arg3=0`,
  ).catch(() => {});
  await sleep(10000);
  const p = await pose();
  console.log(
    `\nreturned to preset ${home}: pan ${p.pan}, tilt ${p.tilt}, moving ${p.moving}`,
  );
}
