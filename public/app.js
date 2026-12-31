// The Camera Tracker webapp. Names and labels come from AIS and other devices,
// so they are only ever put into the page as text.
import {
  API,
  api,
  applyMode,
  backoffDelay,
  formatAge,
  formatBearing,
  formatClock,
  formatDate,
  isReadOnly,
  loginStatus,
  formatRange,
  formatSpeed,
  invertedByHost,
  jogVector,
  loadWaypoints,
  parseLatLon,
  positionTarget,
  selfValue,
  stateText,
  captionShowsState,
  themeFor,
  updateList,
  zoomTicks,
} from "./lib.js";
import { watchChart } from "./plotter/panel.js";

const $ = (id) => document.getElementById(id);
/** Shown as Freeboard's side panel rather than as a page of its own. */
const embedded = /[?&]panel\b/.test(window.location.search);
if (embedded) document.body.classList.add("embedded");
const CAMERA_KEY = "cameraTracker.camera";

/**
 * Freeboard's sandbox answers every dialog with "no": there, a second tap on the
 * button confirms.
 */
function confirmed(button, question, again) {
  if (!embedded) return window.confirm(question);
  const label = button.getAttribute("data-label");
  if (label !== null) {
    button.textContent = label;
    button.removeAttribute("data-label");
    return true;
  }
  button.setAttribute("data-label", button.textContent);
  button.textContent = again;
  setTimeout(() => {
    if (button.getAttribute("data-label") === null) return;
    button.textContent = button.getAttribute("data-label");
    button.removeAttribute("data-label");
  }, 4000);
  return false;
}
let cameras = [];
let selected;
let jogTimer;
let rangeUnits;
let speedUnits;
let clockOffset;
let updatedAt;
let failures = 0;

const say = (text) => {
  $("message").textContent = text;
};

async function attempt(action) {
  try {
    await action();
    say("");
  } catch (e) {
    say(e.message);
  }
}

/** Say why the controls are gone: vanishing without a word reads as a bug. */
function setReadOnly(readOnly) {
  document.body.classList.toggle("readonly", readOnly);
  $("readonly").hidden = !readOnly;
  if (readOnly) selectTab("targets");
}

/** A request that moves the camera; read-only users lose the controls. */
async function control(busy, action) {
  say(busy);
  try {
    await action();
    say("");
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      setReadOnly(true);
    }
    say(e.message);
  }
}

const camera = () => cameras.find((c) => c.id === selected);
const path = (action) => `/cameras/${encodeURIComponent(selected)}/${action}`;

/** The slider shows magnification; the server takes a fraction of the range. */
function zoomFraction() {
  const slider = $("zoom");
  const min = Number(slider.min);
  const span = Number(slider.max) - min;
  return Math.min(1, Math.max(0, (Number(slider.value) - min) / span));
}

const zoomChoice = () => ($("autozoom").checked ? "auto" : zoomFraction());

let zoomWanted;
let zoomSending = false;
let zoomHeld = 0;
let zoomRange = "";

/** One request at a time, always with the latest wish: a drag sends many. */
async function sendZoom(zoom) {
  zoomWanted = zoom;
  if (zoomSending) return;
  zoomSending = true;
  while (zoomWanted !== undefined) {
    const next = zoomWanted;
    zoomWanted = undefined;
    await control("", () => api(path("zoom"), { zoom: next }));
  }
  zoomSending = false;
  // The camera needs a moment before its reading is worth showing.
  zoomHeld = Date.now() + 1500;
}

function buildZoomScale(min, max) {
  const range = `${min}:${max}`;
  if (range === zoomRange) return;
  zoomRange = range;
  $("zoom").min = String(min);
  $("zoom").max = String(max);
  const scale = $("zoomticks");
  scale.textContent = "";
  for (const tick of zoomTicks(min, max)) {
    const mark = document.createElement("span");
    mark.textContent = tick.label;
    if (!tick.label) mark.className = "minor";
    // The thumb's centre travels from half its width to the far end less that.
    mark.style.left = `calc(${tick.at * 100}% + ${0.625 - tick.at * 1.25}rem)`;
    scale.appendChild(mark);
  }
}

const showZoomValue = (zoom) => {
  $("zoomvalue").textContent = `${zoom.toFixed(1)}×`;
};

async function loadZoom() {
  const id = selected;
  const info = await api(path("zoom"));
  if (id !== selected || !(info.max > info.min)) return;
  buildZoomScale(info.min, info.max);
  // Never pull the slider out from under a finger.
  if (zoomSending || Date.now() < zoomHeld) return;
  $("zoom").value = String(info.zoom);
  showZoomValue(info.zoom);
}

const track = async (target) => {
  let summary = "";
  await control("Starting…", async () => {
    if (!$("allcameras").checked) {
      show(await api(path("track"), { target, zoom: zoomChoice() }));
      return;
    }
    const { results } = await api("/track-all", {
      target,
      zoom: zoomChoice(),
    });
    const on = results.filter((r) => r.outcome === "tracking").length;
    const others = results
      .filter((r) => r.outcome !== "tracking")
      .map((r) => `${r.id}: ${r.message || r.outcome}`);
    summary =
      `${on} of ${results.length} cameras tracking` +
      (others.length ? `. Waiting or failed: ${others.join("; ")}` : ".");
    show(await api(path("session")));
  });
  if (summary) say(summary);
};

function show(session) {
  $("state").textContent = stateText(session);
  // The camera's own caption already says it, where the picture is shown.
  $("state").hidden = videoShown && captionShowsState(session);
  $("followclosest").checked = session.followClosest === true;
  $("mobbar").hidden = !(session.mob || session.mobPaused);
  $("mobresume").hidden = session.mobPaused !== true;
  $("light").hidden = session.lightable !== true;
  $("light").textContent = session.lit ? "Light off" : "Light on";
  $("lookout").checked = session.lookout === true;
  $("lookoutnext").hidden = session.lookout !== true;
  if (session.state !== "offline" && !zoomSending) {
    const auto = session.fixedZoom === undefined;
    $("autozoom").checked = auto;
    $("zoom").disabled = auto;
  }
  const theme =
    session.collisionAlert || session.mob || session.mobPaused
      ? "theme-red"
      : themeFor(session.state);
  $("view").className = $("videocard").className = `panel ${theme}`;
  $("target").textContent = (session.target && session.target.label) || "-";
  const aim = session.aim;
  $("bearing").textContent = aim ? formatBearing(aim.info.bearingTrue) : "-";
  $("range").textContent = aim ? formatRange(aim.info.range, rangeUnits) : "-";
  $("aim").textContent = aim
    ? `${aim.pan.toFixed(1)}° / ${aim.tilt.toFixed(1)}° / ${aim.zoom.toFixed(1)}×`
    : "-";
}

/** Unreachable data must not look current: neutral and dashes. */
function showOffline(reason, retryMs) {
  $("offline").hidden = false;
  $("offline").textContent =
    `No data: ${reason}. Next try in ${Math.round(retryMs / 1000)} s.`;
  $("link").textContent = "Offline";
  $("link").className = "theme-red";
  show({ state: "offline" });
  $("state").textContent = "-";
}

function showOnline() {
  $("offline").hidden = true;
  $("link").textContent = "Online";
  $("link").className = "theme-green";
}

function chrome() {
  const now = Date.now();
  const clock = formatClock(now, clockOffset);
  $("clock").textContent = clock;
  $("date").textContent = formatDate(now, clockOffset);
  // Without a ship time the clock already is UTC.
  $("utc").textContent = clock.slice(-1) === "Z" ? "" : formatClock(now);
  $("age").textContent = updatedAt
    ? `updated ${formatAge(now - updatedAt)} ago`
    : "";
}

async function loadUnits() {
  const meta = await selfValue(
    `sensors/cameraTracker/${encodeURIComponent(selected)}/range/meta`,
  );
  rangeUnits = meta && meta.displayUnits;
  const speed = await selfValue("navigation/speedOverGround/meta");
  speedUnits = speed && speed.displayUnits;
}

function viewButton(view) {
  const button = document.createElement("button");
  button.textContent = view.name;
  button.setAttribute("data-write", "");
  if (view.reachable === false) {
    button.disabled = true;
    button.title = "Outside the camera's turning range";
  }
  button.onclick = () =>
    control(`Moving to ${view.name}…`, async () => {
      // A direction goes by its id, a saved view by its name.
      const key = encodeURIComponent(view.id || view.name);
      show(await api(path(`views/${key}/go`), {}));
    });
  return button;
}

/** The four directions and the saved views, on the Manual and Setup tabs. */
async function loadViews() {
  const id = selected;
  const list = await api(path("views"));
  if (id !== selected) return;
  const buttons = $("views");
  buttons.textContent = "";
  for (const v of list.builtIn) {
    buttons.appendChild(viewButton(v));
  }
  for (const v of list.saved) buttons.appendChild(viewButton(v));
  const kept = $("savedviews");
  kept.textContent = "";
  for (const v of list.saved) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = v.name;
    const remove = document.createElement("button");
    remove.textContent = "Delete";
    remove.onclick = () => {
      const again = "Tap again to delete";
      if (!confirmed(remove, `Delete the view "${v.name}"?`, again)) return;
      void attempt(async () => {
        await api(path(`views/${encodeURIComponent(v.name)}/delete`), {});
        await loadViews();
      });
    };
    item.appendChild(name);
    item.appendChild(remove);
    kept.appendChild(item);
  }
}

function select(id) {
  selected = id;
  try {
    window.localStorage.setItem(CAMERA_KEY, id);
  } catch {
    // Storage blocked: the first camera next time.
  }
  $("calibration").textContent = "";
  $("apply").disabled = true;
  for (const button of Array.from($("cameras").children)) {
    button.setAttribute("aria-pressed", String(button.dataset.id === id));
  }
  zoomRange = "";
  zoomHeld = 0;
  $("recalibration").hidden = !camera().canRecalibrate;
  show(camera().session);
  void loadUnits();
  void loadZoom().catch(() => undefined);
  void loadViews().catch(() => undefined);
  void loadLoudhailer().catch(() => undefined);
}

async function loadCameras() {
  cameras = await api("/cameras");
  for (const c of cameras) {
    const button = document.createElement("button");
    button.textContent = c.name;
    button.dataset.id = c.id;
    button.onclick = () => select(c.id);
    $("cameras").appendChild(button);
  }
  // Nothing to choose with a single camera.
  $("cameras").hidden = cameras.length < 2;
  $("allcameras-row").hidden = cameras.length < 2;
  if (!cameras.length) {
    // Thrown rather than said: a successful action clears the message.
    throw new Error(
      "No cameras configured. Add one under Server → Plugin Config → Camera Tracker.",
    );
  }
  document.querySelector("main").hidden = false;
  const last = storedCamera();
  select(cameras.some((c) => c.id === last) ? last : cameras[0].id);
}

function storedCamera() {
  try {
    return window.localStorage.getItem(CAMERA_KEY);
  } catch {
    return null;
  }
}

function row(onClick, parts) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  for (const tag of parts) button.appendChild(document.createElement(tag));
  button.setAttribute("data-write", "");
  button.onclick = onClick;
  item.appendChild(button);
  return item;
}

/** The one row of a list that has nothing to show. */
function emptyRow(text) {
  const item = document.createElement("li");
  item.textContent = text;
  return item;
}

async function loadTargets() {
  const list = (await api("/targets")).slice(0, 40);
  updateList(
    $("targets"),
    list.length ? list : [undefined],
    (t) => (t ? `${t.kind}:${t.id}` : "empty"),
    (t) =>
      t
        ? row(() => track({ kind: t.kind, id: t.id }), ["strong", "span"])
        : emptyRow("No targets with a current position."),
    (node, t) => {
      if (!t) return;
      node.querySelector("strong").textContent = t.label;
      const details = [
        t.kind === "fused" ? "radar" : "AIS",
        formatRange(t.range, rangeUnits),
        formatBearing(t.bearing),
      ];
      // Left out when the vessel reports none: 0.0 would claim it is still.
      if (t.speed !== undefined) {
        details.push(formatSpeed(t.speed, speedUnits));
      }
      details.push(formatAge(t.ageMs));
      node.querySelector("span").textContent = details.join(" · ");
    },
  );
}

/** What is in the picture now, left to right; tap one to track it. */
async function loadInView() {
  const id = selected;
  const found = await api(path("in-view"));
  if (id !== selected) return;
  const items = found.items.slice(0, 12);
  updateList(
    $("inview"),
    items.length ? items : [undefined],
    (t) => (t ? `${t.kind}:${t.id}` : "empty"),
    (t) =>
      t
        ? row(
            () =>
              track(
                t.kind === "position"
                  ? positionTarget(
                      { latitude: t.position.lat, longitude: t.position.lon },
                      t.label,
                    )
                  : { kind: t.kind, id: t.id },
              ),
            ["strong", "span"],
          )
        : emptyRow("Nothing known is in the picture."),
    (node, t) => {
      if (!t) return;
      node.querySelector("strong").textContent = t.label;
      node.querySelector("span").textContent = [
        t.kind === "position"
          ? "waypoint"
          : t.kind === "fused"
            ? "radar"
            : "AIS",
        formatRange(t.range, rangeUnits),
        formatBearing(t.bearing),
      ].join(" · ");
    },
  );
}

/** The phrases of the loudhailer, where this camera may speak. */
async function loadLoudhailer() {
  const id = selected;
  const found = await api(path("loudhailer"));
  if (id !== selected) return;
  $("tab-loudhailer").hidden = !found.enabled;
  if (!found.enabled && !$("panel-loudhailer").hidden) selectTab("targets");
  $("speakstop").hidden = !found.speaking;
  updateList(
    $("phrases"),
    found.enabled ? found.phrases : [],
    (p) => p.id,
    (p) =>
      row(
        () =>
          control("Playing…", async () => {
            await api(path("speak"), { phrase: p.id });
            await loadLoudhailer();
          }),
        ["span"],
      ),
    (node, p) => {
      node.querySelector("span").textContent = p.text;
      node.querySelector("button").disabled = Boolean(found.speaking);
    },
  );
}

const TABS = [
  "targets",
  "waypoints",
  "position",
  "pictures",
  "manual",
  "loudhailer",
  "setup",
];

const PAGE = 12;

function pictureAction(label, onClick) {
  const button = document.createElement("button");
  button.textContent = label;
  button.setAttribute("data-write", "");
  button.onclick = onClick;
  return button;
}

function pictureRow(picture) {
  const url = `${API}/pictures/${picture.id}`;
  const item = document.createElement("li");
  // The panel cannot open a new window: the picture is then just shown.
  const link = document.createElement(embedded ? "div" : "a");
  if (!embedded) {
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
  }
  const image = document.createElement("img");
  image.src = url;
  image.setAttribute("loading", "lazy");
  const what = [picture.reason, picture.target].filter(Boolean).join(" · ");
  image.alt = what || "Picture";
  link.appendChild(image);
  const text = document.createElement("p");
  const when = picture.takenAt
    ? `${formatDate(Date.parse(picture.takenAt), clockOffset)} ${formatClock(Date.parse(picture.takenAt), clockOffset)}`
    : picture.id;
  text.textContent = [when, what].filter(Boolean).join(" · ");
  const actions = document.createElement("div");
  actions.className = "actions";
  const keep = pictureAction("Keep", () =>
    attempt(async () => {
      const on = keep.getAttribute("aria-pressed") !== "true";
      await api(`/pictures/${picture.id}/keep`, { keep: on });
      keep.setAttribute("aria-pressed", String(on));
    }),
  );
  keep.setAttribute("aria-pressed", String(picture.keep === true));
  const download = document.createElement("a");
  download.className = "button";
  download.href = url;
  download.setAttribute("download", picture.id.split("/")[1]);
  download.textContent = "Download";
  const remove = pictureAction("Delete", () => {
    const again = "Tap again to delete";
    if (!confirmed(remove, "Delete this picture?", again)) return;
    void attempt(async () => {
      await api(`/pictures/${picture.id}/delete`, {});
      // A day with no picture left loses its heading.
      const before = item.previousElementSibling;
      const after = item.nextElementSibling;
      item.remove();
      if (
        before &&
        before.classList.contains("day") &&
        !(after && !after.classList.contains("day"))
      ) {
        before.remove();
      }
    });
  });
  actions.appendChild(keep);
  // Nor can it download.
  if (!embedded) actions.appendChild(download);
  actions.appendChild(remove);
  item.appendChild(link);
  item.appendChild(text);
  item.appendChild(actions);
  return item;
}

let oldestPicture;
/** The day of the last picture listed, to start a new heading on a new day. */
let lastDay;

function dayHeading(takenAt) {
  const item = document.createElement("li");
  item.className = "day";
  item.setAttribute("role", "presentation");
  item.textContent = formatDate(Date.parse(takenAt), clockOffset);
  return item;
}

/** The newest pictures, or with `more` the next older ones below them. */
function showPictures(more) {
  return attempt(async () => {
    const before = more && oldestPicture;
    const page = await api(
      before ? `/pictures?before=${encodeURIComponent(before)}` : "/pictures",
    );
    const list = $("pictures");
    if (!before) {
      list.textContent = "";
      lastDay = undefined;
    }
    for (const picture of page) {
      if (picture.takenAt) {
        const day = formatDate(Date.parse(picture.takenAt), clockOffset);
        if (day !== lastDay) list.appendChild(dayHeading(picture.takenAt));
        lastDay = day;
      }
      list.appendChild(pictureRow(picture));
    }
    if (page.length) oldestPicture = page[page.length - 1].id;
    $("olderpictures").hidden = page.length < PAGE;
    $("nopictures").hidden = list.children.length > 0;
  });
}

/** A video of an alert: playable here where the browser can play it. */
function videoRow(video) {
  const item = document.createElement("li");
  const first = video.files[0];
  const url = (file) => `${API}/videos/${file}`;
  const probe = document.createElement("video");
  const playable =
    probe.canPlayType &&
    probe.canPlayType('video/mp4; codecs="hvc1.1.6.L153.B0, mp4a.40.2"') !== "";
  if (playable) {
    probe.controls = true;
    probe.preload = "none";
    probe.src = url(first);
    item.appendChild(probe);
  }
  const text = document.createElement("p");
  const start = Date.parse(video.start);
  const when = `${formatDate(start, clockOffset)} ${formatClock(start, clockOffset)}`;
  const length = video.end
    ? `${Math.max(1, Math.round((Date.parse(video.end) - start) / 60000))} min`
    : video.running
      ? "recording"
      : "";
  const range = video.cpa === undefined ? "" : `CPA ${Math.round(video.cpa)} m`;
  text.textContent = [
    when,
    video.camera,
    video.level,
    video.target,
    range,
    length,
    `${(video.bytes / 1048576).toFixed(0)} MB`,
  ]
    .filter(Boolean)
    .join(" · ");
  item.appendChild(text);
  const actions = document.createElement("div");
  actions.className = "actions";
  // The panel cannot download.
  if (!embedded) {
    for (const [index, file] of video.files.entries()) {
      const download = document.createElement("a");
      download.className = "button";
      download.href = url(file);
      download.setAttribute("download", file.split("/")[1]);
      download.textContent =
        video.files.length > 1 ? `Download part ${index + 1}` : "Download";
      actions.appendChild(download);
    }
  }
  if (!video.running) {
    const remove = pictureAction("Delete", () => {
      const again = "Tap again to delete";
      if (!confirmed(remove, "Delete this video?", again)) return;
      void attempt(async () => {
        await api(`/videos/${video.id}/delete`, {});
        item.remove();
      });
    });
    actions.appendChild(remove);
  }
  item.appendChild(actions);
  return item;
}

let oldestVideo;

function showVideos(more) {
  return attempt(async () => {
    const before = more && oldestVideo;
    const page = await api(
      before ? `/videos?before=${encodeURIComponent(before)}` : "/videos",
    );
    const list = $("videos");
    if (!before) list.textContent = "";
    for (const video of page) list.appendChild(videoRow(video));
    if (page.length) oldestVideo = page[page.length - 1].id;
    $("oldervideos").hidden = page.length < PAGE;
    $("videosheading").hidden = list.children.length === 0;
  });
}

function selectTab(name) {
  endJog();
  for (const tab of TABS) {
    $(`tab-${tab}`).setAttribute("aria-selected", String(tab === name));
    $(`panel-${tab}`).hidden = tab !== name;
  }
  if (name === "waypoints") showWaypoints();
  if (name === "pictures") {
    void showPictures();
    void showVideos();
  }
  if (name === "manual" || name === "setup") void attempt(loadViews);
  if (name === "loudhailer") void attempt(loadLoudhailer);
}

function showWaypoints() {
  void attempt(async () => {
    const waypoints = await loadWaypoints();
    const list = $("waypoints");
    list.textContent = "";
    for (const w of waypoints) {
      const { name, latitude, longitude } = w;
      const item = row(
        () => track(positionTarget({ latitude, longitude }, name)),
        [],
      );
      item.firstChild.textContent = name;
      list.appendChild(item);
    }
    if (!waypoints.length) list.appendChild(emptyRow("No waypoints saved."));
  });
}

/** Run a task again only after the previous run has finished. */
function every(ms, task) {
  const run = async () => {
    if (!document.hidden) await task().catch((e) => say(e.message));
    setTimeout(run, ms);
  };
  void run();
}

/** The session, polled once a second and with backoff while it fails. */
async function poll() {
  let wait = 1000;
  if (selected && !document.hidden) {
    try {
      const session = await api(path("session"));
      failures = 0;
      updatedAt = Date.now();
      showOnline();
      show(session);
    } catch (e) {
      wait = backoffDelay(failures++, Math.random());
      showOffline(e.message, wait);
    }
  }
  setTimeout(poll, wait);
}

/** A preference of this screen: a control panel may not want the picture. */
const VIDEO_KEY = "cameraTracker.video";
let videoShown = true;

function showVideo(shown) {
  videoShown = shown;
  // Until the next reading says whether the picture carries it.
  $("state").hidden = false;
  $("showvideo").setAttribute("aria-pressed", String(shown));
  $("videocard").hidden = !shown;
  // The state belongs over the picture, or else on top of the readout.
  if (shown) {
    // A frame from before it was hidden must not pass as live.
    $("video").removeAttribute("src");
    document.querySelector(".picture").appendChild($("state"));
  } else {
    $("view").insertBefore($("state"), $("view").firstChild);
  }
}

function storedVideo() {
  try {
    return window.localStorage.getItem(VIDEO_KEY) !== "off";
  } catch {
    return true; // storage blocked
  }
}

function toggleVideo() {
  showVideo(!videoShown);
  try {
    window.localStorage.setItem(VIDEO_KEY, videoShown ? "on" : "off");
  } catch {
    // Not remembered, still switched.
  }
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
    control("", async () => {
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
  if (send) void control("", () => api(path("move"), { pan: 0, tilt: 0 }));
}

async function calibrate(apply) {
  const position = parseLatLon($("marklat").value, $("marklon").value);
  if (!position) {
    say("Enter the mark's latitude and longitude in decimal degrees.");
    return;
  }
  // Applying overwrites the stored mounting.
  const again = "Tap again to apply";
  if (apply && !confirmed($("apply"), "Replace the stored pan zero?", again)) {
    return;
  }
  await attempt(async () => {
    const r = await api(path("calibrate-offset"), { position, apply });
    $("calibration").textContent =
      `Pan zero ${r.panZero.toFixed(1)}°, tilt off by ${r.tiltError.toFixed(1)}°, mark at ${formatRange(r.range, rangeUnits)}.` +
      (r.applied ? " Applied." : "");
    $("apply").disabled = r.applied;
  });
}

$("stop").onclick = () =>
  control("Stopping…", async () => show(await api(path("stop"), {})));
$("home").onclick = () =>
  control("Going home…", async () => show(await api(path("home"), {})));
$("shoot").onclick = () =>
  control("Taking a picture…", async () => {
    await api(path("pictures"), {});
    if (!$("panel-pictures").hidden) await showPictures();
  });
$("panorama").onclick = () =>
  control("Starting a panorama round…", async () =>
    show(await api(path("panorama"), {})),
  );
$("olderpictures").onclick = () => showPictures(true);
$("oldervideos").onclick = () => showVideos(true);
$("saveview").onclick = () => {
  const name = $("viewname").value.trim();
  if (!name) {
    say("Give the view a name.");
    return;
  }
  void attempt(async () => {
    await api(path("views"), { name });
    $("viewname").value = "";
    await loadViews();
  });
};
$("followclosest").onchange = () => {
  const enabled = $("followclosest").checked;
  void control(enabled ? "Starting…" : "Stopping…", async () => {
    show(await api(path("follow-closest"), { enabled }));
  });
};
$("lookout").onchange = () => {
  const enabled = $("lookout").checked;
  void control(enabled ? "Starting…" : "Stopping…", async () => {
    show(await api(path("lookout"), { enabled }));
  });
};
$("mobresume").onclick = () =>
  control("Back to the alarm…", async () => {
    show(await api(path("mob/resume"), {}));
  });
$("light").onclick = () =>
  control("Light…", async () => {
    const on = $("light").textContent === "Light on";
    show(await api(path("light"), { on }));
  });
$("speakstop").onclick = () =>
  control("Stopping…", async () => {
    await api(path("speak/stop"), {});
    await loadLoudhailer();
  });
$("lookoutnext").onclick = () =>
  control("Next vessel…", async () =>
    show(await api(path("lookout/next"), {})),
  );
$("autozoom").onchange = () => {
  $("zoom").disabled = $("autozoom").checked;
  void sendZoom(zoomChoice());
};
$("zoom").oninput = () => {
  zoomHeld = Date.now() + 1500;
  showZoomValue(Number($("zoom").value));
  if (!$("autozoom").checked) void sendZoom(zoomFraction());
};
$("recalibrate").onclick = () => {
  const question = "Recalibrate? The camera swings for about a minute.";
  const again = "Tap again to recalibrate";
  if (!confirmed($("recalibrate"), question, again)) return;
  void attempt(async () => show(await api(path("recalibrate"), {})));
};
$("trackpos").onclick = () => {
  const position = parseLatLon($("lat").value, $("lon").value);
  if (position) void track(positionTarget(position));
  else say("Enter latitude and longitude in decimal degrees.");
};
showVideo(storedVideo());
$("showvideo").onclick = toggleVideo;
for (const tab of TABS) $(`tab-${tab}`).onclick = () => selectTab(tab);
$("check").onclick = () => calibrate(false);
$("apply").onclick = () => calibrate(true);
for (const button of Array.from(document.querySelectorAll("[data-jog]"))) {
  button.addEventListener("pointerdown", () => startJog(button.dataset.jog));
  for (const type of ["pointerup", "pointerleave", "pointercancel"]) {
    button.addEventListener(type, () => endJog());
  }
}
window.addEventListener("blur", () => endJog());

// Ask up front, so nobody presses a button that is going to be refused.
every(30000, async () => {
  const login = await loginStatus();
  if (login) setReadOnly(isReadOnly(login));
});
every(30000, async () => {
  await applyMode(document.documentElement);
  const offset = await selfValue("environment/time/timezoneOffset");
  clockOffset = offset && offset.value;
});
every(1000, async () => {
  chrome();
  document.documentElement.classList.toggle("inverted", invertedByHost(window));
});
void attempt(loadCameras).then(() => {
  if (embedded && selected) {
    // Outside Freeboard nothing answers; the page works without it.
    watchChart((target) => void track(target)).catch((e) => say(e.message));
  }
  void poll();
  every(5000, async () => {
    if (selected) await loadTargets();
  });
  every(2000, async () => {
    // Only where it is shown: each asks the camera where it points.
    if (selected && !$("panel-targets").hidden) await loadInView();
  });
  every(1500, async () => {
    // Shows what is playing, and ends the Stop button when it is over.
    if (selected && !$("panel-loudhailer").hidden) await loadLoudhailer();
  });
  every(1500, async () => {
    if (selected) await loadZoom();
  });
  every(700, async () => {
    // No snapshots while hidden: they load the camera and the link.
    if (selected && videoShown) await refreshPicture();
  });
});
