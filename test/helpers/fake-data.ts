import type { DataApi } from "../../src/signalk.js";

export const NOW = Date.parse("2026-12-06T12:00:00.000Z");

/** A Signal K leaf as the server stores it, `ageSeconds` old at NOW. */
export function leaf(value: unknown, ageSeconds = 0, source = "test.src") {
  return {
    value,
    $source: source,
    timestamp: new Date(NOW - ageSeconds * 1000).toISOString(),
  };
}

/** A DataApi over a plain object tree: paths are dot-separated keys. */
export function fakeData(
  tree: Record<string, unknown>,
  selfContext = "vessels.urn:mrn:imo:mmsi:111111111",
): DataApi {
  const walk = (path: string): unknown => {
    let node: unknown = tree;
    for (const key of path.split(".")) {
      // Vessel context ids contain colons but no dots, so plain splitting works.
      if (typeof node !== "object" || node === null) return undefined;
      node = (node as Record<string, unknown>)[key];
    }
    return node;
  };
  return {
    selfContext,
    getPath: walk,
    getSelfPath: (path) => walk(`${selfContext}.${path}`),
  };
}

/** Builds { vessels: { "urn...": node } } style trees. */
export function boat(tree: Record<string, unknown>) {
  return { vessels: { "urn:mrn:imo:mmsi:111111111": tree } };
}
