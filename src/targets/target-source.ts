import type { AimTarget } from "../geometry/aim.js";
import {
  distance,
  initialBearing,
  offsetPosition,
  type LatLon,
} from "../geometry/earth.js";
import {
  isRecord,
  numberLeaf,
  plainString,
  positionLeaf,
  readLeaf,
  type DataApi,
  type PositionLeaf,
} from "../signalk.js";
import type { PluginSettings } from "../types.js";

// Resolves a target reference (AIS vessel, fused sensor target or fixed
// position) to a current position, checked for staleness and dead-reckoned to
// "now" (SPEC.md §2, §5). Reads `vessels.*` and `targets.*` as published by
// the server and by signalk-target-fusion.

type TargetSettings = Pick<
  PluginSettings,
  "aisStaleSeconds" | "fusedStaleSeconds" | "targetListRangeMetres"
>;

export type TargetRef =
  | { kind: "ais"; id: string }
  | { kind: "fused"; id: string }
  | { kind: "position"; lat: number; lon: number; name?: string };

export interface TargetInfo extends AimTarget {
  kind: "ais" | "fused" | "position";
  id: string;
  label: string;
  positionAgeMs: number;
  /** Over ground, m/s, as reported with the position. */
  speed?: number;
}

export type TargetFailure = "not-found" | "lost" | "stale";

export type TargetResult =
  { ok: true; target: TargetInfo } | { ok: false; reason: TargetFailure };

export interface Candidate {
  kind: "ais" | "fused";
  id: string;
  label: string;
  range: number;
  /** True bearing from own position, radians. */
  bearing: number;
  ageMs: number;
  length?: number;
  /** Over ground, m/s, as reported with the position. */
  speed?: number;
  /** For an AIS vessel: the sensor target linked to it. */
  fusedWith?: string;
}

const MMSI_URN = "urn:mrn:imo:mmsi:";
const MIN_SPEED = 0.1;
/** Moving targets are never extrapolated further than this. */
const MAX_EXTRAPOLATION_S = 300;
/** COG/SOG must be reported this close in time to the position to be used with it. */
const MOTION_MAX_LAG_MS = 60_000;

/** Accepts a bare MMSI, a `urn:mrn:imo:mmsi:` id or a full `vessels.` context. */
export function normaliseAisId(id: string): string {
  const trimmed = id.trim().replace(/^vessels\./, "");
  return /^\d{3,}$/.test(trimmed) ? `${MMSI_URN}${trimmed}` : trimmed;
}

interface Resolved {
  position: LatLon;
  timestampMs: number | undefined;
  ageMs: number;
}

export class TargetSource {
  constructor(
    private readonly api: DataApi,
    private readonly settings: TargetSettings,
  ) {}

  read(ref: TargetRef, nowMs: number): TargetResult {
    switch (ref.kind) {
      case "position":
        return this.readFixed(ref);
      case "ais":
        return this.readAis(normaliseAisId(ref.id), nowMs);
      case "fused":
        return this.readFused(ref.id, nowMs);
    }
  }

  private readFixed(ref: {
    lat: number;
    lon: number;
    name?: string;
  }): TargetResult {
    if (
      !Number.isFinite(ref.lat) ||
      !Number.isFinite(ref.lon) ||
      Math.abs(ref.lat) > 90 ||
      Math.abs(ref.lon) > 180
    ) {
      return { ok: false, reason: "not-found" };
    }
    return {
      ok: true,
      target: {
        kind: "position",
        id: "position",
        label: ref.name?.trim() || "Position",
        position: { lat: ref.lat, lon: ref.lon },
        positionAgeMs: 0,
      },
    };
  }

  /** Position of a `navigation.position` node, extrapolated with its COG/SOG. */
  private resolve(
    navigation: unknown,
    staleMs: number,
    nowMs: number,
  ): Resolved | "lost" | "stale" {
    const nav = isRecord(navigation) ? navigation : {};
    const pos: PositionLeaf | null | undefined = positionLeaf(nav.position);
    if (!pos) return "lost";
    const age =
      pos.timestampMs === undefined ? 0 : Math.max(0, nowMs - pos.timestampMs);
    if (age > staleMs) return "stale";

    let position = pos.position;
    const cog = numberLeaf(nav.courseOverGroundTrue);
    const sog = numberLeaf(nav.speedOverGround);
    if (
      cog &&
      sog &&
      sog.value >= MIN_SPEED &&
      pos.timestampMs !== undefined &&
      cog.timestampMs !== undefined &&
      sog.timestampMs !== undefined &&
      Math.abs(cog.timestampMs - pos.timestampMs) <= MOTION_MAX_LAG_MS &&
      Math.abs(sog.timestampMs - pos.timestampMs) <= MOTION_MAX_LAG_MS
    ) {
      const dt = Math.min(age / 1000, MAX_EXTRAPOLATION_S);
      position = offsetPosition(
        position,
        sog.value * dt * Math.cos(cog.value),
        sog.value * dt * Math.sin(cog.value),
      );
    }
    return { position, timestampMs: pos.timestampMs, ageMs: age };
  }

  private vesselMeta(node: unknown): { label?: string; length?: number } {
    if (!isRecord(node)) return {};
    const out: { label?: string; length?: number } = {};
    const label = plainString(node.name) ?? plainString(node.mmsi);
    if (label) out.label = label;
    const design = isRecord(node.design) ? node.design : {};
    const length = readLeaf(design.length);
    if (
      length &&
      isRecord(length.value) &&
      typeof length.value.overall === "number"
    ) {
      out.length = length.value.overall;
    }
    return out;
  }

  private readAis(id: string, nowMs: number): TargetResult {
    const node = this.api.getPath(`vessels.${id}`);
    if (!isRecord(node)) return { ok: false, reason: "not-found" };
    const resolved = this.resolve(
      node.navigation,
      this.settings.aisStaleSeconds * 1000,
      nowMs,
    );
    if (typeof resolved === "string") return { ok: false, reason: resolved };
    const meta = this.vesselMeta(node);
    return {
      ok: true,
      target: {
        kind: "ais",
        id,
        label: meta.label ?? id,
        position: resolved.position,
        positionAgeMs: resolved.ageMs,
        ...this.speed(node.navigation),
        ...(meta.length !== undefined && { length: meta.length }),
      },
    };
  }

  private linkedVesselId(node: Record<string, unknown>): string | undefined {
    const link = readLeaf(node.sameAs);
    return typeof link?.value === "string" && link.value.startsWith("vessels.")
      ? link.value.slice("vessels.".length)
      : undefined;
  }

  private readFused(id: string, nowMs: number): TargetResult {
    const node = this.api.getPath(`targets.${id}`);
    if (!isRecord(node)) return { ok: false, reason: "not-found" };

    const own = this.resolve(
      node.navigation,
      this.settings.fusedStaleSeconds * 1000,
      nowMs,
    );

    const vesselId = this.linkedVesselId(node);
    const vessel = vesselId
      ? this.api.getPath(`vessels.${vesselId}`)
      : undefined;
    const meta = this.vesselMeta(vessel);
    const aisPos =
      vesselId && isRecord(vessel)
        ? this.resolve(
            vessel.navigation,
            this.settings.aisStaleSeconds * 1000,
            nowMs,
          )
        : undefined;
    const aisOk =
      aisPos !== undefined && typeof aisPos !== "string" ? aisPos : undefined;
    const ownOk = typeof own === "string" ? undefined : own;

    let chosen: Resolved | undefined;
    if (ownOk && aisOk) {
      // Prefer the fresher of the two.
      chosen =
        (ownOk.timestampMs ?? 0) >= (aisOk.timestampMs ?? 0) ? ownOk : aisOk;
    } else {
      chosen = ownOk ?? aisOk;
    }
    if (!chosen)
      return { ok: false, reason: typeof own === "string" ? own : "lost" };

    return {
      ok: true,
      target: {
        kind: "fused",
        id,
        label: meta.label ?? id,
        position: chosen.position,
        positionAgeMs: chosen.ageMs,
        ...this.speed(
          chosen === aisOk && isRecord(vessel)
            ? vessel.navigation
            : node.navigation,
        ),
        ...(meta.length !== undefined && { length: meta.length }),
      },
    };
  }

  /** Reported speed, unless it is much older or newer than the position. */
  private speed(navigation: unknown): { speed?: number } {
    const nav = isRecord(navigation) ? navigation : {};
    const sog = numberLeaf(nav.speedOverGround);
    if (!sog) return {};
    const at = positionLeaf(nav.position)?.timestampMs;
    const apart =
      at !== undefined && sog.timestampMs !== undefined
        ? Math.abs(sog.timestampMs - at)
        : 0;
    return apart <= MOTION_MAX_LAG_MS ? { speed: sog.value } : {};
  }

  /** Vessels and sensor targets around own ship, nearest first; a fused pair is listed once. */
  listCandidates(nowMs: number): Candidate[] {
    const own = positionLeaf(this.api.getSelfPath("navigation.position"));
    if (!own) return [];
    const selfId = this.api.selfContext?.replace(/^vessels\./, "");

    const out: Candidate[] = [];
    const byVessel = new Map<string, Candidate>();

    const vessels = this.api.getPath("vessels");
    if (isRecord(vessels)) {
      for (const [id, node] of Object.entries(vessels)) {
        if (id === selfId || !isRecord(node)) continue;
        const r = this.resolve(
          node.navigation,
          this.settings.aisStaleSeconds * 1000,
          nowMs,
        );
        if (typeof r === "string") continue;
        const meta = this.vesselMeta(node);
        const c: Candidate = {
          kind: "ais",
          id,
          label: meta.label ?? id,
          range: distance(own.position, r.position),
          bearing: initialBearing(own.position, r.position),
          ageMs: r.ageMs,
          ...(meta.length !== undefined && { length: meta.length }),
          ...this.speed(node.navigation),
        };
        out.push(c);
        byVessel.set(id, c);
      }
    }

    const targets = this.api.getPath("targets");
    if (isRecord(targets)) {
      for (const [id, node] of Object.entries(targets)) {
        if (!isRecord(node)) continue;
        const r = this.resolve(
          node.navigation,
          this.settings.fusedStaleSeconds * 1000,
          nowMs,
        );
        if (typeof r === "string") continue;
        const linked = this.linkedVesselId(node);
        const partner = linked ? byVessel.get(linked) : undefined;
        if (partner) {
          partner.fusedWith = id;
          Object.assign(partner, {
            ...this.speed(node.navigation),
            ...(partner.speed !== undefined && { speed: partner.speed }),
          });
          continue;
        }
        out.push({
          kind: "fused",
          id,
          label: id,
          range: distance(own.position, r.position),
          bearing: initialBearing(own.position, r.position),
          ageMs: r.ageMs,
          ...this.speed(node.navigation),
        });
      }
    }

    return out
      .filter((c) => c.range <= this.settings.targetListRangeMetres)
      .sort((a, b) => a.range - b.range);
  }
}
