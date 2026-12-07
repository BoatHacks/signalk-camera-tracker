// Pure helpers for the webapp and the Freeboard panel.

export const API = "/plugins/signalk-camera-tracker";

const NM = 1852;

export function formatRange(metres) {
  return metres < NM
    ? `${Math.round(metres)} m`
    : `${(metres / NM).toFixed(2)} nm`;
}

export function formatBearing(radians) {
  const degrees = Math.round((radians * 180) / Math.PI);
  return `${String(((degrees % 360) + 360) % 360).padStart(3, "0")}°`;
}

export function formatAge(ms) {
  const s = Math.round(ms / 1000);
  return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`;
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

export const positionTarget = (position, name) => ({
  kind: "position",
  position,
  ...(name && { name }),
});

/** Signal K waypoint resources (GeoJSON points) as a list sorted by name. */
export function waypointList(resources) {
  return Object.values(resources ?? {})
    .flatMap((w) => {
      const [longitude, latitude] = w?.feature?.geometry?.coordinates ?? [];
      return Number.isFinite(latitude) && Number.isFinite(longitude)
        ? [{ name: w.name || "Waypoint", latitude, longitude }]
        : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadWaypoints() {
  const res = await fetch("/signalk/v2/api/resources/waypoints", {
    credentials: "same-origin",
  });
  if (!res.ok) throw new Error(`Could not read waypoints (${res.status})`);
  return waypointList(await res.json());
}

// Request helper: JSON in and out, with the server's message on failure.
export async function api(path, body) {
  const init =
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        };
  const res = await fetch(`${API}${path}`, {
    credentials: "same-origin",
    ...init,
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error("Not allowed: log in to Signal K with enough rights.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(data.message ?? `Request failed (${res.status})`);
  return data;
}
