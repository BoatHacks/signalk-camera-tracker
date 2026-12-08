import { isRecord, plainString, readLeaf, type DataApi } from "../signalk.js";
import type { TargetInfo } from "../targets/target-source.js";

// What goes into a picture's EXIF comment: why it was taken, own navigation
// data and what is known about the target.

/** EXIF has to fit into one 64 kB segment of the JPEG. */
const MAX_COMMENT = 60_000;

export interface Value {
  value: unknown;
  timestamp?: string;
  source?: string;
}

/** Every value below a node of the data tree, by dotted path. */
export function values(node: unknown): Record<string, Value> {
  const out: Record<string, Value> = {};
  const walk = (n: unknown, path: string[]): void => {
    if (!isRecord(n)) return;
    if (path.length && "value" in n) {
      out[path.join(".")] = {
        value: n.value,
        ...(typeof n.timestamp === "string" && { timestamp: n.timestamp }),
        ...(typeof n.$source === "string" && { source: n.$source }),
      };
    }
    for (const [key, child] of Object.entries(n)) {
      if (!["value", "values", "meta", "$source", "pgn"].includes(key))
        walk(child, [...path, key]);
    }
  };
  walk(node, []);
  return out;
}

function vessel(node: unknown): Record<string, unknown> {
  if (!isRecord(node)) return {};
  const design = isRecord(node.design) ? node.design : {};
  const communication = isRecord(node.communication) ? node.communication : {};
  const read = (n: unknown) => readLeaf(n)?.value;
  const entries = {
    name: plainString(node.name),
    mmsi: plainString(node.mmsi),
    callSign: plainString(communication.callsignVhf),
    shipType: read(design.aisShipType),
    length: read(design.length),
    beam: read(design.beam),
    draft: read(design.draft),
  };
  return {
    ...Object.fromEntries(
      Object.entries(entries).filter(([, v]) => v !== undefined),
    ),
    navigation: values(node.navigation),
  };
}

export function targetDetails(
  data: DataApi,
  target: Pick<TargetInfo, "kind" | "id" | "label" | "position">,
): Record<string, unknown> {
  const { kind, id, label, position } = target;
  const base = { kind, id, label, position };
  if (kind === "ais")
    return { ...base, ...vessel(data.getPath(`vessels.${id}`)) };
  if (kind !== "fused") return base;
  const node = data.getPath(`targets.${id}`);
  if (!isRecord(node)) return base;
  const link = readLeaf(node.sameAs)?.value;
  return {
    ...base,
    ...(typeof link === "string" && vessel(data.getPath(link))),
    sensor: values(node.navigation),
  };
}

/** The details as JSON, shortened if they would not fit into the picture. */
export function commentFor(details: Record<string, unknown>): string {
  const full = JSON.stringify(details);
  if (full.length <= MAX_COMMENT) return full;
  const bare = (v: unknown): unknown => {
    if (!isRecord(v)) return v;
    if ("value" in v && ("timestamp" in v || "source" in v))
      return { value: v.value };
    return Object.fromEntries(Object.entries(v).map(([k, c]) => [k, bare(c)]));
  };
  const short = JSON.stringify({
    ...(bare(details) as object),
    shortened: "times and sources left out",
  });
  if (short.length <= MAX_COMMENT) return short;
  const rest = Object.fromEntries(
    Object.entries(details).filter(
      ([key]) => key !== "navigation" && key !== "target",
    ),
  );
  return JSON.stringify({ ...rest, shortened: "navigation left out" });
}
