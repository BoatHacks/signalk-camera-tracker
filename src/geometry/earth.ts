import { rad, deg } from "./angles.js";

// Great-circle helpers on a spherical earth. Accurate to well under a metre
// per kilometre, far finer than any heading or GPS error here.

export interface LatLon {
  lat: number;
  lon: number;
}

const EARTH_RADIUS = 6371008.8;

/** Great-circle distance in metres. */
export function distance(a: LatLon, b: LatLon): number {
  const phi1 = rad(a.lat);
  const phi2 = rad(b.lat);
  const dPhi = phi2 - phi1;
  const dLambda = rad(b.lon - a.lon);
  const h =
    Math.sin(dPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial true bearing from a to b in radians, [0, 2pi). */
export function initialBearing(a: LatLon, b: LatLon): number {
  const phi1 = rad(a.lat);
  const phi2 = rad(b.lat);
  const dLambda = rad(b.lon - a.lon);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const bearing = Math.atan2(y, x);
  return bearing < 0 ? bearing + 2 * Math.PI : bearing;
}

/** Move a position by metres north and east (flat approximation, for small offsets). */
export function offsetPosition(
  from: LatLon,
  north: number,
  east: number,
): LatLon {
  if (north === 0 && east === 0) return { lat: from.lat, lon: from.lon };
  return {
    lat: from.lat + deg(north / EARTH_RADIUS),
    lon: from.lon + deg(east / (EARTH_RADIUS * Math.cos(rad(from.lat)))),
  };
}
