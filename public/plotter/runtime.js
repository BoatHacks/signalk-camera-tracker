// Headless: keeps the chart overlay in step with what the cameras are doing.
import { api } from "../lib.js";
import { connect } from "./bus.js";
import { overlayData } from "./geo.js";

let client;

async function ownPosition() {
  const res = await fetch("/signalk/v1/api/vessels/self/navigation/position", {
    credentials: "same-origin",
  });
  return res.ok ? (await res.json()).value : undefined;
}

let shown = "";
async function update() {
  let data = overlayData([], undefined);
  try {
    data = overlayData(await api("/cameras"), await ownPosition());
  } catch {
    // Server or plugin unavailable: show nothing rather than a stale picture.
  }
  const next = JSON.stringify(data);
  if (next !== shown) {
    await client.call("overlay.setData", {
      overlayId: "camera-aim",
      source: "aim",
      data,
    });
    shown = next;
  }
}

async function loop() {
  await update().catch(() => undefined);
  setTimeout(loop, 1000);
}

async function start() {
  client = await connect();
  if (client.has("overlays.data")) void loop();
}
void start();
