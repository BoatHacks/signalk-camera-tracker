import type {
  Aim,
  CameraLimits,
  Mounting,
  PluginSettings,
  UnreachableReason,
} from "../types.js";
import { deg, rad, wrap360, wrapPi } from "./angles.js";
import {
  distance,
  initialBearing,
  offsetPosition,
  type LatLon,
} from "./earth.js";

// Turns own-ship pose, a target position and the camera mounting into the pan,
// tilt and zoom to command (ARCHITECTURE.md §2.3). Pure: no Signal K, no camera.
//
// Units: heading, roll and pitch in radians (as Signal K publishes them);
// positions in degrees; distances in metres; pan, tilt and field of view in
// degrees in the camera's native frame; zoom as optical magnification.

export interface OwnPose {
  /** Position of the GPS antenna. */
  position: LatLon;
  /** True heading, radians. */
  heading: number;
  /** Radians, positive when the starboard side goes down. Missing = level. */
  roll?: number;
  /** Radians, positive bow up. Missing = level. */
  pitch?: number;
}

export interface AimTarget {
  position: LatLon;
  /** Overall length in metres, if known. */
  length?: number;
  /** Height of the aim point above the waterline, metres (default 0). */
  height?: number;
}

export interface AimInput {
  own: OwnPose;
  target: AimTarget;
  mounting: Mounting;
  /** Camera height above the waterline, metres (resolved by the caller from the mounting or design.airHeight). */
  cameraHeight: number;
  limits: CameraLimits;
  settings: Pick<
    PluginSettings,
    "defaultTargetSizeMetres" | "zoomFillFraction"
  >;
}

/** Effective earth radius with standard refraction (k = 0.13): 7/6 of the real radius. */
const EFFECTIVE_RADIUS = (6371008.8 * 7) / 6;
/** Ranges below this are treated as "on top of the camera". */
const MIN_RANGE = 0.5;
/** A miss of this many degrees past a limit still counts as reachable (and is clamped). */
const LIMIT_TOLERANCE_DEG = 0.25;

/** Horizontal field of view in degrees at a given optical magnification. */
export function hfovAtZoom(limits: CameraLimits, zoom: number): number {
  return deg(2 * Math.atan(Math.tan(rad(limits.hfovWide) / 2) / zoom));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Clamp a pan angle into the camera's range, which may have a dead zone. */
export function clampPan(
  pan: number,
  limits: CameraLimits,
): { pan: number; clamped: number } {
  const { panMin, panMax } = limits;
  if (panMax - panMin >= 360) {
    return { pan: panMin + wrap360(pan - panMin), clamped: 0 };
  }
  const a = panMin + wrap360(pan - panMin);
  if (a <= panMax) return { pan: a, clamped: 0 };
  const toMax = a - panMax;
  const toMin = panMin + 360 - a;
  return toMin < toMax
    ? { pan: panMin, clamped: toMin }
    : { pan: panMax, clamped: toMax };
}

export function computeAim(input: AimInput): Aim {
  const { own, target, mounting, cameraHeight, limits, settings } = input;

  // 1. Camera position: GPS position plus the mounting offset (forward, starboard) rotated by heading.
  const sinH = Math.sin(own.heading);
  const cosH = Math.cos(own.heading);
  const cameraPosition = offsetPosition(
    own.position,
    mounting.offsetX * cosH - mounting.offsetY * sinH,
    mounting.offsetX * sinH + mounting.offsetY * cosH,
  );

  // 2. Range and bearing to the target.
  const range = distance(cameraPosition, target.position);
  const usedRange = Math.max(range, MIN_RANGE);
  const bearingTrue =
    range < MIN_RANGE
      ? own.heading
      : initialBearing(cameraPosition, target.position);
  const relativeBearing = wrapPi(bearingTrue - own.heading);

  // 3. Depression below horizontal, with earth curvature and refraction.
  const drop = cameraHeight - (target.height ?? 0);
  const depression =
    Math.atan2(drop, usedRange) + usedRange / (2 * EFFECTIVE_RADIUS);

  // 4. Rotate the direction (x forward, y starboard, z down, aligned with heading)
  //    into the boat's own frame by undoing pitch, then roll.
  const ux = Math.cos(depression) * Math.cos(relativeBearing);
  const uy = Math.cos(depression) * Math.sin(relativeBearing);
  const uz = Math.sin(depression);
  const roll = own.roll ?? 0;
  const pitch = own.pitch ?? 0;
  const x1 = Math.cos(pitch) * ux - Math.sin(pitch) * uz;
  const z1 = Math.sin(pitch) * ux + Math.cos(pitch) * uz;
  const y2 = Math.cos(roll) * uy + Math.sin(roll) * z1;
  const z2 = -Math.sin(roll) * uy + Math.cos(roll) * z1;
  const bodyPan = Math.atan2(y2, x1);
  const bodyDepression = Math.atan2(z2, Math.hypot(x1, y2));

  // 5. Camera frame: pan from panZero and direction; tilt follows the mount orientation.
  const rawPan = mounting.panZero + mounting.panSign * deg(bodyPan);
  const rawTilt =
    (mounting.orientation === "inverted" ? -1 : 1) * deg(bodyDepression);

  // 6. Reachability.
  const pan = clampPan(rawPan, limits);
  const tilt = clamp(rawTilt, limits.tiltMin, limits.tiltMax);
  const tiltClamped = Math.abs(tilt - rawTilt);
  let reason: UnreachableReason | undefined;
  if (pan.clamped > LIMIT_TOLERANCE_DEG) reason = "pan-dead-zone";
  else if (tiltClamped > LIMIT_TOLERANCE_DEG) reason = "tilt-limit";

  // 7. Zoom: make the target fill the set fraction of the frame width.
  const size = target.length ?? settings.defaultTargetSizeMetres;
  const spanned = 2 * Math.atan(size / (2 * usedRange));
  const neededFov = spanned / settings.zoomFillFraction;
  const zoom =
    neededFov >= rad(179)
      ? limits.zoomMin
      : clamp(
          Math.tan(rad(limits.hfovWide) / 2) / Math.tan(neededFov / 2),
          limits.zoomMin,
          limits.zoomMax,
        );

  const aim: Aim = {
    pan: pan.pan,
    tilt,
    zoom,
    reachable: reason === undefined,
    info: { range, bearingTrue, relativeBearing, depression },
  };
  if (reason) aim.reason = reason;
  return aim;
}
