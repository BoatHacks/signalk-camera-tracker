import { clampPan } from "../geometry/aim.js";
import type { CameraLimits, Mounting } from "../types.js";

// The four directions of the boat, as pan and tilt of a camera
// (docs/plans/m18-view-buttons.md). They follow from the mounting alone, so
// nothing needs setting up and no heading is involved.

export type DirectionId = "ahead" | "starboard" | "astern" | "port";

export interface BuiltInView {
  id: DirectionId;
  name: string;
  pan: number;
  tilt: number;
  zoom: number;
  /** The camera can turn there. */
  reachable: boolean;
}

/** Degrees to starboard of straight ahead. */
const DIRECTIONS: readonly [DirectionId, string, number][] = [
  ["ahead", "Ahead", 0],
  ["starboard", "Starboard", 90],
  ["astern", "Astern", 180],
  ["port", "Port", -90],
];

export const DIRECTION_IDS: readonly string[] = DIRECTIONS.map(([id]) => id);

/** A miss of this many degrees past a limit still counts as reachable. */
const TOLERANCE_DEG = 0.25;

/** Can the camera pan to this many degrees to starboard of straight ahead? */
export function canTurnTo(
  mounting: Mounting,
  limits: CameraLimits,
  relativeDegrees: number,
): boolean {
  const { clamped } = clampPan(
    mounting.panZero + mounting.panSign * relativeDegrees,
    limits,
  );
  return clamped <= TOLERANCE_DEG;
}

/** One direction, degrees to starboard of straight ahead, at the widest zoom. */
export function viewAt(
  mounting: Mounting,
  limits: CameraLimits,
  relativeDegrees: number,
  downAngle: number,
): { pan: number; tilt: number; zoom: number; reachable: boolean } {
  const wanted = mounting.orientation === "inverted" ? -downAngle : downAngle;
  const { pan } = clampPan(
    mounting.panZero + mounting.panSign * relativeDegrees,
    limits,
  );
  return {
    pan,
    tilt: Math.min(limits.tiltMax, Math.max(limits.tiltMin, wanted)),
    zoom: limits.zoomMin,
    reachable: canTurnTo(mounting, limits, relativeDegrees),
  };
}

/** Each direction at the widest zoom, `downAngle` degrees below horizontal. */
export function builtInViews(
  mounting: Mounting,
  limits: CameraLimits,
  downAngle: number,
): BuiltInView[] {
  const wanted = mounting.orientation === "inverted" ? -downAngle : downAngle;
  const tilt = Math.min(limits.tiltMax, Math.max(limits.tiltMin, wanted));
  return DIRECTIONS.map(([id, name, relative]) => {
    const { pan } = clampPan(
      mounting.panZero + mounting.panSign * relative,
      limits,
    );
    return {
      id,
      name,
      pan,
      tilt,
      zoom: limits.zoomMin,
      reachable: canTurnTo(mounting, limits, relative),
    };
  });
}
