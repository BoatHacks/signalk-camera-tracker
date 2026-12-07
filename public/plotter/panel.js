// The Freeboard panel: pick a camera, see its state, track from a short list or
// from a selection on the chart.
import {
  api,
  applyMode,
  formatBearing,
  formatRange,
  selfValue,
  themeFor,
  updateList,
} from "../lib.js";
import { connect } from "./bus.js";
import { targetFromSelection } from "./geo.js";

const $ = (id) => document.getElementById(id);
const path = (action) =>
  `/cameras/${encodeURIComponent($("camera").value)}/${action}`;

let rangeUnits;

async function attempt(action) {
  try {
    await action();
    $("message").textContent = "";
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      document.body.classList.add("readonly");
    }
    $("message").textContent = e.message;
  }
}

function show(session) {
  const aim = session.aim;
  $("status").className = `panel ${themeFor(session.state)}`;
  $("status").textContent = [
    session.error ? `${session.state}: ${session.error}` : session.state,
    session.target && session.target.label,
    aim && formatBearing(aim.info.bearingTrue),
    aim && formatRange(aim.info.range, rangeUnits),
    session.attitude && session.attitude !== "ok" && "no roll/pitch correction",
  ]
    .filter(Boolean)
    .join(" · ");
}

const track = (target) =>
  attempt(async () => show(await api(path("track"), { target })));

function createRow(t) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.setAttribute("data-write", "");
  button.onclick = () => track({ kind: t.kind, id: t.id });
  item.appendChild(button);
  return item;
}

async function refresh() {
  try {
    show(await api(path("session")));
  } catch (e) {
    // Unreachable data must not look current.
    $("status").className = "panel theme-offline";
    $("status").textContent = "No data";
    throw e;
  }
  const targets = await api("/targets");
  updateList(
    $("targets"),
    targets.slice(0, 10),
    (t) => `${t.kind}:${t.id}`,
    createRow,
    (node, t) => {
      node.firstChild.textContent = `${t.label} · ${formatRange(t.range, rangeUnits)} · ${formatBearing(t.bearing)}`;
    },
  );
}

async function appearance() {
  await applyMode(document.documentElement);
  if ($("camera").value) {
    const meta = await selfValue(
      `sensors/cameraTracker/${encodeURIComponent($("camera").value)}/range/meta`,
    );
    rangeUnits = meta && meta.displayUnits;
  }
  setTimeout(appearance, 30000);
}

async function loadCameras() {
  const cameras = await api("/cameras");
  for (const c of cameras) $("camera").appendChild(new Option(c.name, c.id));
  if (!cameras.length) throw new Error("No cameras configured.");
  const last = localStorage.getItem("cameraTracker.camera");
  if (cameras.some((c) => c.id === last)) $("camera").value = last;
}

$("camera").onchange = () => {
  localStorage.setItem("cameraTracker.camera", $("camera").value);
  void attempt(refresh);
};
$("stop").onclick = () =>
  attempt(async () => show(await api(path("stop"), {})));
$("home").onclick = () =>
  attempt(async () => show(await api(path("home"), {})));

async function loop() {
  if ($("camera").value && !document.hidden) await attempt(refresh);
  setTimeout(loop, 3000);
}

// "Point camera here" chosen on the chart.
const chosen = (invocation) => {
  const target = targetFromSelection(invocation && invocation.target);
  if (target && $("camera").value) void track(target);
};

async function start() {
  await attempt(loadCameras);
  void appearance();
  void loop();
  const client = await connect();
  chosen(client.context.invocation);
  await client.on("action.invoked", chosen);
}
void start();
