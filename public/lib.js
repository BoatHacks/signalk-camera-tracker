// Pure helpers and the server calls shared by the webapp and the Freeboard panel.
// Chromium 69 (Navico displays) is the floor: no ?. or ??, no top-level await.

export const API = "/plugins/signalk-camera-tracker";

/** An arithmetic formula over `value`, parsed by hand: never evaluated as code. */
export function parseFormula(formula) {
  const tokens = String(formula).match(
    /\d+(\.\d+)?([eE][+-]?\d+)?|value|[-+*/^()]|\S/g,
  );
  if (!tokens) return undefined;
  let at = 0;
  const take = (t) => (tokens[at] === t ? (at++, true) : false);

  function binary(next, operators) {
    let left = next();
    while (left && operators[tokens[at]]) {
      const op = operators[tokens[at++]];
      const a = left;
      const b = next();
      left = b && ((v) => op(a(v), b(v)));
    }
    return left;
  }
  const sum = () =>
    binary(product, { "+": (a, b) => a + b, "-": (a, b) => a - b });
  const product = () =>
    binary(power, { "*": (a, b) => a * b, "/": (a, b) => a / b });
  const power = () => binary(unary, { "^": (a, b) => Math.pow(a, b) });
  function unary() {
    if (take("-")) {
      const a = unary();
      return a && ((v) => -a(v));
    }
    if (take("(")) {
      const inner = sum();
      return take(")") ? inner : undefined;
    }
    const t = tokens[at++];
    if (t === "value") return (v) => v;
    return t !== undefined && /^\d/.test(t) ? () => Number(t) : undefined;
  }

  const result = sum();
  return at === tokens.length ? result : undefined;
}

const three = (n) => String(Number(n.toPrecision(3)));

/** A distance in the server's display unit, or in metres and kilometres. */
export function formatRange(metres, units) {
  if (!Number.isFinite(metres)) return "-";
  if (units && units.formula && units.formula !== "value" && units.symbol) {
    const convert = parseFormula(units.formula);
    if (convert) return `${three(convert(metres))} ${units.symbol}`;
  }
  return metres < 1000
    ? `${Math.round(metres)} m`
    : `${three(metres / 1000)} km`;
}

/** A speed in the server's display unit, or else in knots. */
export function formatSpeed(metresPerSecond, units) {
  if (!Number.isFinite(metresPerSecond)) return "-";
  if (units && units.formula && units.formula !== "value" && units.symbol) {
    const convert = parseFormula(units.formula);
    if (convert) {
      return `${convert(metresPerSecond).toFixed(1)} ${units.symbol}`;
    }
  }
  return `${(metresPerSecond * 1.943844).toFixed(1)} kn`;
}

export function formatBearing(radians) {
  const degrees = Math.round((radians * 180) / Math.PI);
  return `${String(((degrees % 360) + 360) % 360).padStart(3, "0")}°`;
}

export function formatAge(ms) {
  const s = Math.round(ms / 1000);
  return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`;
}

/**
 * Ship's time without a zone when environment.time.timezoneOffset ((-)hhmm) is
 * known, otherwise UTC with Z. Never the browser's own time zone.
 */
/** `(-)hhmm` as `environment.time.timezoneOffset` has it, in minutes. */
function offsetMinutes(offset) {
  const n = Number(offset);
  if (offset === null || offset === "" || !Number.isFinite(n)) return undefined;
  return (
    (n < 0 ? -1 : 1) *
    (Math.floor(Math.abs(n) / 100) * 60 + (Math.abs(n) % 100))
  );
}

const shifted = (ms, offset) =>
  new Date(ms + (offsetMinutes(offset) || 0) * 60000).toISOString();

/** Ship time without a zone, or else UTC with a Z. */
export function formatClock(ms, offset) {
  const text = shifted(ms, offset).slice(11, 16);
  return offsetMinutes(offset) === undefined ? `${text}Z` : text;
}

/** YYYY-MM-DD, on the same clock as formatClock. */
export function formatDate(ms, offset) {
  return shifted(ms, offset).slice(0, 10);
}

/** Reconnect delay: 1 s doubling to 60 s, with up to 20 % jitter. */
export function backoffDelay(attempt, random) {
  return Math.min(60000, 1000 * Math.pow(2, attempt)) * (1 + 0.2 * random);
}

/** Colour class of a session. Idle or unreachable is neutral, never green. */
export function themeFor(state) {
  const themes = {
    tracking: "theme-green",
    acquiring: "theme-teal",
    "out-of-range": "theme-orange",
    lost: "theme-orange",
    error: "theme-red",
  };
  return themes[state] || "theme-offline";
}

// Pan velocity is in the camera's degrees, so on a camera whose pan runs
// counter-clockwise (panSign -1) left and right swap. Positive tilt points down.
export function jogVector(direction, speed, panSign = 1) {
  const vectors = {
    left: { pan: -speed * panSign, tilt: 0 },
    right: { pan: speed * panSign, tilt: 0 },
    up: { pan: 0, tilt: -speed },
    down: { pan: 0, tilt: speed },
  };
  const v = vectors[direction];
  return { pan: v.pan || 0, tilt: v.tilt || 0 };
}

export function parseLatLon(latText, lonText) {
  const number = (t) => {
    const s = String(t).trim().replace(",", ".");
    return s === "" ? NaN : Number(s);
  };
  const latitude = number(latText);
  const longitude = number(lonText);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : undefined;
}

export const positionTarget = (position, name) =>
  Object.assign({ kind: "position", position }, name ? { name } : {});

/** Signal K waypoint resources (GeoJSON points) as a list sorted by name. */
export function waypointList(resources) {
  return Object.values(resources || {})
    .flatMap((w) => {
      const point = w && w.feature && w.feature.geometry;
      const [longitude, latitude] = (point && point.coordinates) || [];
      return Number.isFinite(latitude) && Number.isFinite(longitude)
        ? [{ name: w.name || "Waypoint", latitude, longitude }]
        : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Keep a list's rows in step with the data, reusing the nodes so focus and
 * scroll position survive an update.
 */
export function updateList(list, items, keyOf, create, update) {
  const old = new Map();
  for (const node of Array.from(list.children)) {
    old.set(node.dataset.key, node);
  }
  items.forEach((item, index) => {
    const key = keyOf(item);
    let node = old.get(key);
    if (node) old.delete(key);
    else {
      node = create(item);
      node.dataset.key = key;
    }
    update(node, item);
    if (list.children[index] !== node) {
      list.insertBefore(node, list.children[index] || null);
    }
  });
  old.forEach((node) => node.remove());
}

export async function loadWaypoints() {
  const res = await fetch("/signalk/v2/api/resources/waypoints", {
    credentials: "same-origin",
  });
  if (!res.ok) throw new Error(`Could not read waypoints (${res.status})`);
  return waypointList(await res.json());
}

/** A value under vessels.self, or undefined when it cannot be read. */
export async function selfValue(path) {
  try {
    const res = await fetch(`/signalk/v1/api/vessels/self/${path}`, {
      credentials: "same-origin",
    });
    return res.ok ? await res.json() : undefined;
  } catch {
    return undefined;
  }
}

/** Day or night from environment.mode; anything but "night" is day. */
export async function applyMode(root) {
  const mode = await selfValue("environment/mode");
  root.dataset.mode = mode && mode.value === "night" ? "night" : "day";
}

/**
 * True when the pages around this one turn its colours round, as Signal K UI
 * does with every app in its dark and night colours.
 */
export function invertedByHost(win) {
  let inverted = false;
  try {
    // Two inversions around it cancel out.
    for (let w = win; w.frameElement; w = w.parent) {
      const { filter } = w.parent.getComputedStyle(w.frameElement);
      if (/invert\(1\)/.test(filter)) inverted = !inverted;
    }
  } catch {
    // A page from elsewhere around it: its style cannot be read.
  }
  return inverted;
}

// Request helper: JSON in and out, with the server's message on failure.
export async function api(path, body) {
  const init = { credentials: "same-origin" };
  if (body !== undefined) {
    init.method = "POST";
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${API}${path}`, init);
  const fail = (message) =>
    Object.assign(new Error(message), { status: res.status });
  if (res.status === 401 || res.status === 403) {
    throw fail("Not allowed: log in to Signal K with enough rights.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw fail(data.message || `Request failed (${res.status})`);
  }
  return data;
}

/** True when the server's login status says commands will be refused. */
export function isReadOnly(login) {
  return Boolean(
    login &&
    login.authenticationRequired &&
    (login.status !== "loggedIn" || login.userLevel === "readonly"),
  );
}

export async function loginStatus() {
  const res = await fetch("/skServer/loginStatus", {
    credentials: "same-origin",
  });
  return res.ok ? res.json() : undefined;
}

/** Scale marks for a zoom slider: numbered ones and half steps between. */
export function zoomTicks(min, max) {
  const span = max - min;
  if (!(span > 0)) return [];
  const step = [0.5, 1, 2, 5, 10, 20].filter((s) => span / s <= 7)[0] || 50;
  const ticks = [];
  for (
    let i = Math.ceil((min * 2) / step - 1e-9);
    (i * step) / 2 <= max + 1e-9;
    i++
  ) {
    const value = (i * step) / 2;
    ticks.push({
      value,
      at: (value - min) / span,
      label: i % 2 === 0 ? `${value}×` : "",
    });
  }
  return ticks;
}

/** The session in one line, as shown over the picture. */
export function captionShowsState(session) {
  return (
    session.captioned === true &&
    !session.recalibrating &&
    ["acquiring", "tracking", "out-of-range", "lost"].indexOf(session.state) >=
      0
  );
}

export function stateText(session) {
  let text = session.error
    ? `${session.state}: ${session.error}`
    : session.state;
  if (session.recalibrating) text = "recalibrating";
  if (session.panorama) text = "panorama round";
  if (session.collisionAlert) text = `COLLISION ALERT: ${text}`;
  if (session.recording) text = `${text} (recording video)`;
  return session.attitude && session.attitude !== "ok"
    ? `${text} (no roll/pitch correction)`
    : text;
}
