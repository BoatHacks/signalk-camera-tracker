import type { OwnPose } from "../geometry/aim.js";
import { wrap360, rad, deg } from "../geometry/angles.js";
import { offsetPosition } from "../geometry/earth.js";
import {
  ageMs,
  isRecord,
  numberLeaf,
  positionLeaf,
  readLeaf,
  type DataApi,
} from "../signalk.js";
import type { PluginSettings } from "../types.js";

// Own-ship pose from the Signal K data model, checked for freshness and
// advanced to "now" (heading with rate of turn, position with COG and SOG),
// because the boat's sensors update at about 0.3 to 1 Hz (SPEC.md §13).

type PoseSettings = Pick<
  PluginSettings,
  "headingStaleSeconds" | "attitudeStaleSeconds"
>;

export type PoseFailure =
  "no-position" | "position-stale" | "no-heading" | "heading-stale";

export interface PoseInfo {
  headingAgeMs: number;
  positionAgeMs: number;
  headingSource: "true" | "magnetic";
  attitude: "ok" | "stale" | "missing";
}

export type PoseResult =
  | { ok: true; pose: OwnPose; info: PoseInfo }
  | { ok: false; reason: PoseFailure };

/** Positions older than this are not trusted at all. */
const POSITION_STALE_MS = 30_000;
/** Rate of turn only counts when this fresh. */
const ROT_MAX_AGE_MS = 3_000;
/** Heading is never advanced for longer than this. */
/** True heading this much older than magnetic is passed over. */
const TRUE_HEADING_LAG_MS = 2000;
const HEADING_ADVANCE_MAX_S = 5;
/** Position is never advanced for longer than this. */
const POSITION_ADVANCE_MAX_S = 10;
/** Below this speed the boat counts as stationary. */
const MIN_SPEED = 0.1;

export class PoseSource {
  constructor(
    private readonly api: DataApi,
    private readonly settings: PoseSettings,
  ) {}

  /** `design.airHeight` in metres, if the vessel publishes it. */
  airHeight(): number | undefined {
    return numberLeaf(this.api.getSelfPath("design.airHeight"))?.value;
  }

  read(nowMs: number): PoseResult {
    const pos = positionLeaf(this.api.getSelfPath("navigation.position"));
    if (!pos) return { ok: false, reason: "no-position" };
    const positionAge =
      pos.timestampMs === undefined ? 0 : Math.max(0, nowMs - pos.timestampMs);
    if (positionAge > POSITION_STALE_MS)
      return { ok: false, reason: "position-stale" };

    const heading = this.heading(nowMs);
    if (!heading.ok) return heading;

    return {
      ok: true,
      pose: {
        position: this.advancePosition(pos, nowMs),
        heading: heading.value,
        ...this.attitude(nowMs),
      },
      info: {
        headingAgeMs: heading.ageMs,
        positionAgeMs: positionAge,
        headingSource: heading.source,
        attitude: this.attitudeState(nowMs),
      },
    };
  }

  private heading(
    nowMs: number,
  ):
    | { ok: true; value: number; ageMs: number; source: "true" | "magnetic" }
    | { ok: false; reason: PoseFailure } {
    const maxAge = this.settings.headingStaleSeconds * 1000;
    const trueHeading = numberLeaf(
      this.api.getSelfPath("navigation.headingTrue"),
    );
    const magnetic = numberLeaf(
      this.api.getSelfPath("navigation.headingMagnetic"),
    );
    const age = (l: { timestampMs: number | undefined }) =>
      l.timestampMs === undefined ? 0 : Math.max(0, nowMs - l.timestampMs);

    const variation = numberLeaf(
      this.api.getSelfPath("navigation.magneticVariation"),
    );
    // A derived true heading can lag its inputs by many seconds.
    const magneticIsNewer =
      !!trueHeading &&
      !!magnetic &&
      !!variation &&
      age(trueHeading) - age(magnetic) > TRUE_HEADING_LAG_MS;

    let value: number;
    let leafAge: number;
    let source: "true" | "magnetic";
    let timestampMs: number | undefined;
    if (trueHeading && age(trueHeading) <= maxAge && !magneticIsNewer) {
      value = trueHeading.value;
      leafAge = age(trueHeading);
      source = "true";
      timestampMs = trueHeading.timestampMs;
    } else if (magnetic && age(magnetic) <= maxAge) {
      value = magnetic.value + (variation?.value ?? 0);
      leafAge = age(magnetic);
      source = "magnetic";
      timestampMs = magnetic.timestampMs;
    } else if (trueHeading || magnetic) {
      return { ok: false, reason: "heading-stale" };
    } else {
      return { ok: false, reason: "no-heading" };
    }

    const rot = numberLeaf(this.api.getSelfPath("navigation.rateOfTurn"));
    if (rot && age(rot) <= ROT_MAX_AGE_MS && timestampMs !== undefined) {
      const dt = Math.min(
        Math.max(0, (nowMs - timestampMs) / 1000),
        HEADING_ADVANCE_MAX_S,
      );
      value += rot.value * dt;
    }
    return {
      ok: true,
      value: rad(wrap360(deg(value))),
      ageMs: leafAge,
      source,
    };
  }

  private advancePosition(
    pos: {
      position: { lat: number; lon: number };
      timestampMs: number | undefined;
    },
    nowMs: number,
  ): { lat: number; lon: number } {
    const cog = numberLeaf(
      this.api.getSelfPath("navigation.courseOverGroundTrue"),
    );
    const sog = numberLeaf(this.api.getSelfPath("navigation.speedOverGround"));
    if (
      !cog ||
      !sog ||
      sog.value < MIN_SPEED ||
      pos.timestampMs === undefined
    ) {
      return { lat: pos.position.lat, lon: pos.position.lon };
    }
    const fresh = (l: { timestampMs: number | undefined }) =>
      l.timestampMs !== undefined &&
      Math.abs(l.timestampMs - pos.timestampMs!) <= 30_000;
    if (!fresh(cog) || !fresh(sog)) {
      return { lat: pos.position.lat, lon: pos.position.lon };
    }
    const dt = Math.min(
      Math.max(0, (nowMs - pos.timestampMs) / 1000),
      POSITION_ADVANCE_MAX_S,
    );
    return offsetPosition(
      pos.position,
      sog.value * dt * Math.cos(cog.value),
      sog.value * dt * Math.sin(cog.value),
    );
  }

  private attitudeLeaf() {
    const leaf = readLeaf(this.api.getSelfPath("navigation.attitude"));
    if (!leaf || !isRecord(leaf.value)) return undefined;
    const { roll, pitch } = leaf.value;
    if (typeof roll !== "number" || typeof pitch !== "number") return undefined;
    return { leaf, roll, pitch };
  }

  private attitudeState(nowMs: number): "ok" | "stale" | "missing" {
    const a = this.attitudeLeaf();
    if (!a) return "missing";
    return ageMs(a.leaf, nowMs) <= this.settings.attitudeStaleSeconds * 1000
      ? "ok"
      : "stale";
  }

  private attitude(nowMs: number): { roll?: number; pitch?: number } {
    const a = this.attitudeLeaf();
    if (!a || this.attitudeState(nowMs) !== "ok") return {};
    return { roll: a.roll, pitch: a.pitch };
  }
}
