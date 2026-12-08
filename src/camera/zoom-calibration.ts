import type { ZoomPoint } from "../types.js";
import type { CameraDriver } from "./driver.js";

// A camera's zoom reading need not be the real magnification (the reference
// Dahua reports 3.95x where the picture is enlarged about 2.9x). With measured
// points, everything above the driver works in real magnification.

type Pair = readonly [from: number, to: number];

/** Piecewise linear through the points; beyond the last, its ratio is kept. */
function interpolate(value: number, points: readonly Pair[]): number {
  const [firstFrom, firstTo] = points[0]!;
  if (value <= firstFrom) return (value * firstTo) / firstFrom;
  for (let i = 1; i < points.length; i++) {
    const [a, x] = points[i - 1]!;
    const [b, y] = points[i]!;
    if (value <= b) return x + ((value - a) / (b - a)) * (y - x);
  }
  const [lastFrom, lastTo] = points[points.length - 1]!;
  return (value * lastTo) / lastFrom;
}

/** @param points rising in both values; 1x is taken as exact unless measured. */
export function zoomCurve(points: readonly ZoomPoint[]) {
  const all = points.some((p) => p.reported <= 1)
    ? points
    : [{ reported: 1, actual: 1 }, ...points];
  const forward = all.map((p): Pair => [p.reported, p.actual]);
  const back = all.map((p): Pair => [p.actual, p.reported]);
  return {
    toActual: (reported: number) => interpolate(reported, forward),
    toReported: (actual: number) => interpolate(actual, back),
  };
}

export function calibrateZoom(
  driver: CameraDriver,
  points: readonly ZoomPoint[] | undefined,
): CameraDriver {
  if (!points?.length) return driver;
  const { toActual, toReported } = zoomCurve(points);
  return {
    async caps() {
      const caps = await driver.caps();
      return {
        ...caps,
        limits: {
          ...caps.limits,
          zoomMin: toActual(caps.limits.zoomMin),
          zoomMax: toActual(caps.limits.zoomMax),
        },
      };
    },
    async pose() {
      const pose = await driver.pose();
      return { ...pose, zoom: toActual(pose.zoom) };
    },
    moveAbsolute: ({ zoom, ...target }) =>
      driver.moveAbsolute(
        zoom === undefined ? target : { ...target, zoom: toReported(zoom) },
      ),
    moveVelocity: (velocity) => driver.moveVelocity(velocity),
    stop: () => driver.stop(),
    gotoPreset: (token) => driver.gotoPreset(token),
    snapshot: () => driver.snapshot(),
    ...(driver.hasSiren && { hasSiren: () => driver.hasSiren!() }),
    ...(driver.siren && { siren: (on: boolean) => driver.siren!(on) }),
    ...(driver.restartPtz && { restartPtz: () => driver.restartPtz!() }),
    ...(driver.captionPrepare && {
      captionPrepare: () => driver.captionPrepare!(),
    }),
    ...(driver.caption && {
      caption: (content, memo) => driver.caption!(content, memo),
    }),
    ...(driver.info && { info: () => driver.info!() }),
    close: () => driver.close(),
  };
}
