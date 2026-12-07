import type { LatLon } from "./geometry/earth.js";

// Reading Signal K data. Leaves look like `{ value, $source, timestamp }`
// with an ISO timestamp; `null` values mean "no longer available".

/** The part of the Signal K server API the sources read from. */
export interface DataApi {
  /** `vessels.<own id>`; lets sources skip own ship when listing vessels. */
  selfContext?: string;
  getSelfPath(path: string): unknown;
  getPath(path: string): unknown;
}

export interface Leaf {
  value: unknown;
  /** Milliseconds since the epoch; undefined when the leaf carries no usable time. */
  timestampMs: number | undefined;
  source?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readLeaf(node: unknown): Leaf | undefined {
  if (!isRecord(node) || !("value" in node)) return undefined;
  const parsed =
    typeof node.timestamp === "string" ? Date.parse(node.timestamp) : NaN;
  const leaf: Leaf = {
    value: node.value,
    timestampMs: Number.isFinite(parsed) ? parsed : undefined,
  };
  if (typeof node.$source === "string") leaf.source = node.$source;
  return leaf;
}

/** Age of a leaf in milliseconds; a leaf without a timestamp counts as fresh. */
export function ageMs(leaf: Leaf, nowMs: number): number {
  return leaf.timestampMs === undefined
    ? 0
    : Math.max(0, nowMs - leaf.timestampMs);
}

export interface NumberLeaf {
  value: number;
  timestampMs: number | undefined;
}

export function numberLeaf(node: unknown): NumberLeaf | undefined {
  const leaf = readLeaf(node);
  if (!leaf || typeof leaf.value !== "number" || !Number.isFinite(leaf.value)) {
    return undefined;
  }
  return { value: leaf.value, timestampMs: leaf.timestampMs };
}

export interface PositionLeaf {
  position: LatLon;
  timestampMs: number | undefined;
}

/**
 * `undefined`: no such leaf. `null`: the source reports the position as lost.
 * Otherwise the position with its time.
 */
export function positionLeaf(node: unknown): PositionLeaf | null | undefined {
  const leaf = readLeaf(node);
  if (!leaf) return undefined;
  if (leaf.value === null) return null;
  if (!isRecord(leaf.value)) return null;
  const { latitude, longitude } = leaf.value;
  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return null;
  }
  return {
    position: { lat: latitude, lon: longitude },
    timestampMs: leaf.timestampMs,
  };
}

/** A string that is either plain or the value of a leaf (e.g. a vessel name). */
export function plainString(node: unknown): string | undefined {
  const value = isRecord(node) && "value" in node ? node.value : node;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export { isRecord };
