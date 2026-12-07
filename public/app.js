// The Camera Tracker webapp. Names and labels come from AIS and other devices,
// so they are only ever put into the page as text.
import {
  API,
  api,
  formatAge,
  formatBearing,
  formatRange,
  jogVector,
  loadWaypoints,
  parseLatLon,
  positionTarget,
} from "./lib.js";

const $ = (id) => document.getElementById(id);
let cameras = [];
let selected;
let jogTimer;

function say(text) {
  $("message").textContent = text;
}

async function attempt(action) {
  try {
    await action();
    say("");
  } catch (e) {
    say(e.message);
  }
}

const camera = () => cameras.find((c) => c.id === selected);
const path = (action) => `/cameras/${encodeURIComponent(selected)}/${action}`;

function zoomChoice() {
  return $("autozoom").checked ? "auto" : Number($("zoom").value);
}

function track(target) {
  return attempt(async () => {
    show(await api(path("track"), { target, zoom: zoomChoice() }));
  });
}

function show(session) {
  const state = session.error
    ? `${session.state}: ${session.error}`
    : session.state;
  $("state").textContent =
    session.attitude && session.attitude !== "ok"
      ? `${state} (no roll/pitch correction)`
      : state;
  $("target").textContent = session.target?.label ?? "–";
  const aim = session.aim;
  $("bearing").textContent = aim ? formatBearing(aim.info.bearingTrue) : "–";
  $("range").textContent = aim ? formatRange(aim.info.range) : "–";
  $("aim").textContent = aim
    ? `${aim.pan.toFixed(1)}° / ${aim.tilt.toFixed(1)}° / ${aim.zoom.toFixed(1)}×`
    : "–";
}

function select(id) {
  selected = id;
  $("calibration").textContent = "";
  $("apply").disabled = true;
  for (const button of $("cameras").children) {
    button.setAttribute("aria-pressed", String(button.dataset.id === id));
  }
  show(camera().session);
}

async function loadCameras() {
  cameras = await api("/cameras");
  $("cameras").replaceChildren(
    ...cameras.map((c) => {
      const button = document.createElement("button");
      button.textContent = c.name;
      button.dataset.id = c.id;
      button.onclick = () => select(c.id);
      return button;
    }),
  );
  if (!cameras.length) {
    // Thrown rather than said: a successful action clears the message.
    throw new Error(
      "No cameras configured. Add one under Server → Plugin Config → Camera Tracker.",
    );
  }
  document.querySelector("main").hidden = false;
  select(cameras[0].id);
}

async function loadTargets() {
  const list = await api("/targets");
  const items = list.slice(0, 40).map((t) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    const name = document.createElement("strong");
    const detail = document.createElement("span");
    name.textContent = t.label;
    detail.textContent = `${t.kind === "fused" ? "radar" : "AIS"} · ${formatRange(t.range)} · ${formatBearing(t.bearing)} · ${formatAge(t.ageMs)}`;
    button.append(name, detail);
    button.onclick = () => track({ kind: t.kind, id: t.id });
    item.append(button);
    return item;
  });
  if (!items.length) {
    const empty = document.createElement("li");
    empty.textContent = "No targets with a current position.";
    items.push(empty);
  }
  $("targets").replaceChildren(...items);
}

function showWaypoints() {
  if (!$("waypointbox").open) return;
  void attempt(async () => {
    const items = (await loadWaypoints()).map((w) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.textContent = w.name;
      const { latitude, longitude } = w;
      button.onclick = () =>
        track(positionTarget({ latitude, longitude }, w.name));
      item.append(button);
      return item;
    });
    if (!items.length) {
      const empty = document.createElement("li");
      empty.textContent = "No waypoints saved.";
      items.push(empty);
    }
    $("waypoints").replaceChildren(...items);
  });
}

/** Run a task again only after the previous run has finished. */
function every(ms, task) {
  const run = async () => {
    if (selected && !document.hidden) await task().catch((e) => say(e.message));
    setTimeout(run, ms);
  };
  void run();
}

function refreshPicture() {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      $("video").src = image.src;
      resolve();
    };
    image.onerror = () => resolve();
    image.src = `${API}${path("snapshot")}?t=${Date.now()}`;
  });
}

function startJog(direction) {
  endJog(false);
  const move = () =>
    attempt(async () => {
      const velocity = jogVector(
        direction,
        Number($("speed").value),
        camera().mounting.panSign,
      );
      show(await api(path("move"), velocity));
    });
  void move();
  // The server stops a move that is not renewed.
  jogTimer = setInterval(move, 600);
}

function endJog(send = true) {
  if (jogTimer === undefined) return;
  clearInterval(jogTimer);
  jogTimer = undefined;
  if (send) void attempt(() => api(path("move"), { pan: 0, tilt: 0 }));
}

async function calibrate(apply) {
  const position = parseLatLon($("marklat").value, $("marklon").value);
  if (!position) {
    say("Enter the mark's latitude and longitude in decimal degrees.");
    return;
  }
  await attempt(async () => {
    const r = await api(path("calibrate-offset"), { position, apply });
    $("calibration").textContent =
      `Pan zero ${r.panZero.toFixed(1)}°, tilt off by ${r.tiltError.toFixed(1)}°, mark at ${formatRange(r.range)}.` +
      (r.applied ? " Applied." : "");
    $("apply").disabled = r.applied;
  });
}

$("stop").onclick = () =>
  attempt(async () => show(await api(path("stop"), {})));
$("home").onclick = () =>
  attempt(async () => show(await api(path("home"), {})));
$("autozoom").onchange = () => {
  $("zoom").disabled = $("autozoom").checked;
};
$("trackpos").onclick = () => {
  const position = parseLatLon($("lat").value, $("lon").value);
  if (position) void track(positionTarget(position));
  else say("Enter latitude and longitude in decimal degrees.");
};
$("waypointbox").addEventListener("toggle", showWaypoints);
$("check").onclick = () => calibrate(false);
$("apply").onclick = () => calibrate(true);
for (const button of document.querySelectorAll("[data-jog]")) {
  button.addEventListener("pointerdown", () => startJog(button.dataset.jog));
  for (const type of ["pointerup", "pointerleave", "pointercancel"]) {
    button.addEventListener(type, () => endJog());
  }
}
window.addEventListener("blur", () => endJog());

await attempt(loadCameras);
every(1000, async () => show(await api(path("session"))));
every(5000, loadTargets);
every(700, refreshPicture);
