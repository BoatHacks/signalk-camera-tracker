// Angle helpers. Signal K quantities are radians; camera angles are degrees.

export const rad = (degrees: number): number => (degrees * Math.PI) / 180;
export const deg = (radians: number): number => (radians * 180) / Math.PI;

/** Wrap degrees into [0, 360). */
export function wrap360(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

/** Wrap radians into (-pi, pi]. */
export function wrapPi(radians: number): number {
  const twoPi = 2 * Math.PI;
  return radians - twoPi * Math.ceil((radians - Math.PI) / twoPi);
}

/** Shortest distance between two angles in degrees, 0..180. */
export function angularDistance(a: number, b: number): number {
  const d = Math.abs(wrap360(a) - wrap360(b));
  return d > 180 ? 360 - d : d;
}
