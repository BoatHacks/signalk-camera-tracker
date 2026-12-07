export const API: string;
export function formatRange(metres: number): string;
export function formatBearing(radians: number): string;
export function formatAge(ms: number): string;
export function jogVector(
  direction: "left" | "right" | "up" | "down",
  speed: number,
  panSign?: number,
): { pan: number; tilt: number };
export function parseLatLon(
  lat: string,
  lon: string,
): { latitude: number; longitude: number } | undefined;
export function positionTarget(
  position: { latitude: number; longitude: number },
  name?: string,
): {
  kind: "position";
  position: { latitude: number; longitude: number };
  name?: string;
};
export function waypointList(
  resources: unknown,
): { name: string; latitude: number; longitude: number }[];
export function loadWaypoints(): Promise<
  { name: string; latitude: number; longitude: number }[]
>;
export function api(path: string, body?: unknown): Promise<unknown>;
