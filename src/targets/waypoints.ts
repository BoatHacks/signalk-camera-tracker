import { isRecord } from "../signalk.js";
import type { LatLon } from "../geometry/earth.js";

// Waypoints from the server's resources, for "what am I looking at".

export interface WaypointSource {
  listResources(
    query: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
}

export interface Waypoint {
  id: string;
  name: string;
  position: LatLon;
}

/** The waypoints that are points; none where the server cannot say. */
export async function listWaypoints(
  source: WaypointSource | undefined,
): Promise<Waypoint[]> {
  if (!source) return [];
  let all: Record<string, unknown>;
  try {
    all = await source.listResources({});
  } catch {
    return [];
  }
  return Object.entries(all).flatMap(([id, w]) => {
    const point = isRecord(w) && isRecord(w.feature) ? w.feature.geometry : 0;
    const at = isRecord(point) ? point.coordinates : undefined;
    const [lon, lat] = Array.isArray(at) ? (at as unknown[]) : [];
    if (typeof lat !== "number" || typeof lon !== "number") return [];
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    const name = isRecord(w) && typeof w.name === "string" ? w.name : "";
    return [{ id, name: name.trim() || "Waypoint", position: { lat, lon } }];
  });
}
