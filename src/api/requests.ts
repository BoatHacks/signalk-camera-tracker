import { isRecord } from "../signalk.js";
import type { TargetRef } from "../targets/target-source.js";

// Validation of what clients send (SPEC.md §6.1). Ids are restricted because
// they become part of a Signal K path lookup.

export type TrackRequest =
  { ok: true; ref: TargetRef; zoom?: number } | { ok: false; message: string };

const ID = /^[A-Za-z0-9:_-]{1,100}$/;

const bad = (message: string): TrackRequest => ({ ok: false, message });

function parseRef(target: Record<string, unknown>): TargetRef | string {
  const { kind } = target;
  if (kind === "ais" || kind === "fused") {
    const prefix = kind === "ais" ? /^vessels\./ : /^targets\./;
    const id =
      typeof target.id === "string" ? target.id.replace(prefix, "") : "";
    return ID.test(id) ? { kind, id } : "target.id is missing or not valid";
  }
  if (kind === "position") {
    const p = isRecord(target.position) ? target.position : {};
    const { latitude, longitude } = p;
    if (
      typeof latitude !== "number" ||
      typeof longitude !== "number" ||
      !(Math.abs(latitude) <= 90) ||
      !(Math.abs(longitude) <= 180)
    ) {
      return "target.position needs latitude and longitude in degrees";
    }
    const ref: TargetRef = { kind, lat: latitude, lon: longitude };
    if (typeof target.name === "string" && target.name.trim()) {
      ref.name = target.name.trim().slice(0, 80);
    }
    return ref;
  }
  return 'target.kind must be "ais", "fused" or "position"';
}

export function parseTrackRequest(value: unknown): TrackRequest {
  if (!isRecord(value) || !isRecord(value.target)) {
    return bad("expected { target: { kind, ... } }");
  }
  const ref = parseRef(value.target);
  if (typeof ref === "string") return bad(ref);
  const { zoom } = value;
  if (zoom === undefined || zoom === "auto") return { ok: true, ref };
  if (typeof zoom !== "number" || !(zoom >= 0 && zoom <= 1)) {
    return bad('zoom must be "auto" or a number from 0 to 1');
  }
  return { ok: true, ref, zoom };
}
