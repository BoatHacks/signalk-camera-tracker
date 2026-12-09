import type { CameraLimits, Mounting } from "../types.js";
import { deg, rad, wrap360, wrapPi } from "./angles.js";
import { hfovAtZoom, type OwnPose } from "./aim.js";

// The inverse of aiming: what a camera with a given pan, tilt and zoom looks
// at, and which of the known places and vessels are in its picture
// (docs/plans/m17-in-view.md). Pure: no Signal K, no camera.

export interface ViewInput {
  own: OwnPose;
  mounting: Mounting;
  pose: { pan: number; tilt: number; zoom: number };
  limits: CameraLimits;
}

export interface CameraView {
  /** True bearing of the middle of the picture, degrees 0 to 360. */
  bearing: number;
  /** Degrees below horizontal of the middle of the picture. */
  depression: number;
  hfov: number;
  vfov: number;
}

/** The picture is 16 by 9. */
const ASPECT = 9 / 16;
/** Slack for tilt play and slow heading updates, degrees. */
const MARGIN_H = 2;
const MARGIN_V = 3;

export function cameraView(input: ViewInput): CameraView {
  const { own, mounting, pose, limits } = input;
  // Camera frame to the boat's own: the steps of computeAim backwards.
  const pan = rad(mounting.panSign * (pose.pan - mounting.panZero));
  const down = rad((mounting.orientation === "inverted" ? -1 : 1) * pose.tilt);
  const bx = Math.cos(down) * Math.cos(pan);
  const by = Math.cos(down) * Math.sin(pan);
  const bz = Math.sin(down);
  const roll = own.roll ?? 0;
  const pitch = own.pitch ?? 0;
  // Undo roll, then pitch.
  const uy = Math.cos(roll) * by - Math.sin(roll) * bz;
  const z1 = Math.sin(roll) * by + Math.cos(roll) * bz;
  const ux = Math.cos(pitch) * bx + Math.sin(pitch) * z1;
  const uz = -Math.sin(pitch) * bx + Math.cos(pitch) * z1;
  const hfov = hfovAtZoom(limits, pose.zoom);
  return {
    bearing: wrap360(deg(own.heading + Math.atan2(uy, ux))),
    depression: deg(Math.atan2(uz, Math.hypot(ux, uy))),
    hfov,
    vfov: deg(2 * Math.atan(Math.tan(rad(hfov) / 2) * ASPECT)),
  };
}

/**
 * What is in the picture, from left to right, each with its place across the
 * picture (0 to 1). `bearing` is true, radians; `range` metres. It cannot know
 * about a headland in the way.
 */
export function inView<T extends { range: number; bearing: number }>(
  view: CameraView,
  items: T[],
  cameraHeight: number,
): { item: T; x: number }[] {
  const half = Math.tan(rad(view.hfov) / 2);
  return items
    .flatMap((item) => {
      const across = deg(wrapPi(item.bearing - rad(view.bearing)));
      if (Math.abs(across) > view.hfov / 2 + MARGIN_H) return [];
      const below = deg(Math.atan2(cameraHeight, Math.max(item.range, 0.5)));
      if (Math.abs(below - view.depression) > view.vfov / 2 + MARGIN_V) {
        return [];
      }
      const x = 0.5 + Math.tan(rad(across)) / (2 * half);
      return [{ item, across, x: Math.min(1, Math.max(0, x)) }];
    })
    .sort((a, b) => a.across - b.across)
    .map(({ item, x }) => ({ item, x }));
}
