// Does the camera answer other requests while a PositionABS is in flight, can a
// second command preempt it, and can stop interrupt it?
// Usage: CAMERA_ADDRESS=<ip> CAMERA_USER=<user> CAMERA_PASSWORD=<pw> node scripts/measure-concurrency.mjs
import { DigestClient } from "../dist/camera/digest-auth.js";

const { CAMERA_ADDRESS, CAMERA_USER, CAMERA_PASSWORD } = process.env;
const home = process.env.CAMERA_HOME_PRESET ?? "3";
const c = new DigestClient(
  `http://${CAMERA_ADDRESS}`,
  CAMERA_USER,
  CAMERA_PASSWORD,
  15000,
);
const ptz = async (q) =>
  (await c.request(`/cgi-bin/ptz.cgi?${q}`)).body.toString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (t, k) =>
  Number(new RegExp(`${k.replace(/[[\]]/g, "\\$&")}=([-\\d.]+)`).exec(t)?.[1]);
const pose = async () => {
  const t = await ptz("action=getStatus&channel=1");
  return {
    pan: num(t, "status.Postion[0]"),
    mv: /MoveStatus=(\w+)/.exec(t)?.[1],
  };
};
const abs = (pan, a4 = 0) =>
  ptz(
    `action=start&channel=1&code=PositionABS&arg1=${pan}&arg2=40&arg3=1&arg4=${a4}`,
  );
const timed = async (label, fn, t0) => {
  try {
    const r = await fn();
    console.log(
      `  ${label}: returned after ${(performance.now() - t0).toFixed(0)} ms`,
    );
    return r;
  } catch (e) {
    console.log(
      `  ${label}: ${e.code ?? e.message} after ${(performance.now() - t0).toFixed(0)} ms`,
    );
  }
};
async function settle() {
  await sleep(800);
  for (let i = 0; i < 60; i++) {
    const p = await pose().catch(() => ({ mv: "?" }));
    if (p.mv === "Idle") return;
    await sleep(300);
  }
}

try {
  await abs(100);
  await settle();

  console.log("C1 getStatus while a 60 degree PositionABS is in flight:");
  let t0 = performance.now();
  const a = timed("PositionABS 100->160", () => abs(160), t0);
  await sleep(300);
  const t1 = performance.now();
  const s = await timed("getStatus (sent at +300 ms)", pose, t1);
  console.log(`    status said pan ${s?.pan}, ${s?.mv}`);
  await a;
  await settle();

  console.log("C2 a second PositionABS sent 500 ms into the first:");
  await abs(100);
  await settle();
  t0 = performance.now();
  const f = timed("first 100->160", () => abs(160), t0);
  await sleep(500);
  const t2 = performance.now();
  const g = timed("second 160->100 (sent at +500 ms)", () => abs(100), t2);
  await Promise.all([f, g]);
  await sleep(500);
  console.log(`    final pose pan ${(await pose()).pan}`);
  await settle();

  console.log("C3 stop sent 700 ms into a 60 degree PositionABS:");
  await abs(100);
  await settle();
  t0 = performance.now();
  const h = timed("PositionABS 100->160", () => abs(160), t0);
  await sleep(700);
  const t3 = performance.now();
  await timed(
    "stop",
    () => ptz("action=stop&channel=1&code=Up&arg1=0&arg2=0&arg3=0"),
    t3,
  );
  await h;
  await sleep(500);
  console.log(`    pan after stop: ${(await pose()).pan} (target was 160)`);
  await settle();

  console.log(
    "C4 continuous Left: does the start call block, and does status work during it?",
  );
  await abs(100);
  await settle();
  t0 = performance.now();
  await timed(
    "start Left speed 8",
    () => ptz("action=start&channel=1&code=Left&arg1=0&arg2=8&arg3=0"),
    t0,
  );
  await sleep(1000);
  const t4 = performance.now();
  const p4 = await timed("getStatus during motion", pose, t4);
  console.log(`    pan ${p4?.pan} ${p4?.mv}`);
  await ptz("action=stop&channel=1&code=Left&arg1=0&arg2=0&arg3=0");
  await settle();

  console.log(
    "C5 PositionABS arg4 against the blocking time of a 60 degree move:",
  );
  for (const a4 of [0, 1, 4, 8]) {
    await abs(60);
    await settle();
    t0 = performance.now();
    await timed(`arg4=${a4}`, () => abs(120, a4), t0);
    await settle();
  }
} finally {
  await ptz("action=stop&channel=1&code=Up&arg1=0&arg2=0&arg3=0").catch(
    () => {},
  );
  await ptz(
    `action=start&channel=1&code=GotoPreset&arg1=0&arg2=${home}&arg3=0`,
  ).catch(() => {});
  await sleep(10000);
  const p = await pose().catch(() => ({}));
  console.log(`returned to preset ${home}: pan ${p.pan} ${p.mv}`);
}
