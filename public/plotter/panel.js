// The Freeboard panel: pick a camera, see its state, track from a short list or
// from a selection on the chart.
import { api, formatBearing, formatRange } from "../lib.js";
import { connect } from "./bus.js";
import { targetFromSelection } from "./geo.js";

const $ = (id) => document.getElementById(id);
const path = (action) =>
  `/cameras/${encodeURIComponent($("camera").value)}/${action}`;

async function attempt(action) {
  try {
    await action();
    $("message").textContent = "";
  } catch (e) {
    $("message").textContent = e.message;
  }
}

function show(session) {
  const aim = session.aim;
  $("status").textContent = [
    session.error ? `${session.state}: ${session.error}` : session.state,
    session.target?.label,
    aim && formatBearing(aim.info.bearingTrue),
    aim && formatRange(aim.info.range),
    session.attitude && session.attitude !== "ok" && "no roll/pitch correction",
  ]
    .filter(Boolean)
    .join(" · ");
}

const track = (target) =>
  attempt(async () => show(await api(path("track"), { target })));

async function refresh() {
  show(await api(path("session")));
  const targets = await api("/targets");
  $("targets").replaceChildren(
    ...targets.slice(0, 10).map((t) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.textContent = `${t.label} · ${formatRange(t.range)} · ${formatBearing(t.bearing)}`;
      button.onclick = () => track({ kind: t.kind, id: t.id });
      item.append(button);
      return item;
    }),
  );
}

await attempt(async () => {
  const cameras = await api("/cameras");
  $("camera").replaceChildren(...cameras.map((c) => new Option(c.name, c.id)));
  if (!cameras.length) throw new Error("No cameras configured.");
  const last = localStorage.getItem("cameraTracker.camera");
  if (cameras.some((c) => c.id === last)) $("camera").value = last;
});

$("camera").onchange = () => {
  localStorage.setItem("cameraTracker.camera", $("camera").value);
  void attempt(refresh);
};
$("stop").onclick = () =>
  attempt(async () => show(await api(path("stop"), {})));
$("home").onclick = () =>
  attempt(async () => show(await api(path("home"), {})));

async function loop() {
  if ($("camera").value) await attempt(refresh);
  setTimeout(loop, 3000);
}
void loop();

// "Point camera here" chosen on the chart.
const chosen = (invocation) => {
  const target = targetFromSelection(invocation?.target);
  if (target && $("camera").value) void track(target);
};
const client = await connect();
chosen(client.context.invocation);
await client.on("action.invoked", chosen);
