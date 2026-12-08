import type { Caption } from "../camera/driver.js";
import type { TrackerSnapshot } from "../tracker/tracker.js";

// The text written onto the picture (docs/plans/m16-picture-caption.md): name
// and MMSI while tracking, motion and closest approach during a collision alert.

/** The camera cuts long lines at the edge of the picture. */
const MAX_LINE = 48;
const NAUTICAL_MILE = 1852;
const KNOTS = 3600 / NAUTICAL_MILE;

// Coarse steps: every change is a write to the camera.
const distance = (metres: number) =>
  metres < NAUTICAL_MILE
    ? `${Math.round(metres / 10) * 10} m`
    : `${(metres / NAUTICAL_MILE).toFixed(1)} nm`;

const bearing = (radians: number) => {
  const degrees = ((Math.round((radians * 180) / Math.PI) % 360) + 360) % 360;
  return `${String(degrees).padStart(3, "0")}°`;
};

const duration = (seconds: number) => {
  const s = Math.round(seconds / 10) * 10;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** One line of plain text; `|` separates lines on some cameras. */
const line = (text: string) =>
  text
    .replace(/[|\p{Cc}]+/gu, " ")
    .slice(0, MAX_LINE)
    .trim();

/** The caption for what a camera is doing; undefined = leave the picture bare. */
export function composeCaption(
  snapshot: TrackerSnapshot,
  alert: { cpa?: number; tcpa?: number } = {},
): Caption | undefined {
  const { state, target, aim } = snapshot;
  if ((state !== "tracking" && state !== "acquiring") || !target)
    return undefined;
  const mmsi =
    target.kind === "ais" ? /mmsi:(\d+)$/.exec(target.id)?.[1] : undefined;
  const named = target.label !== target.id && target.label !== mmsi;
  const number = mmsi ? `MMSI ${mmsi}` : undefined;
  const name = named || !number ? target.label : number;

  if (!snapshot.collisionAlert) {
    const lines = [name, ...(number && number !== name ? [number] : [])];
    return { lines: lines.map(line), small: true };
  }
  const motion = [
    aim && distance(aim.info.range),
    aim && bearing(aim.info.bearingTrue),
    target.speed !== undefined && `${(target.speed * KNOTS).toFixed(1)} kn`,
  ];
  const approach = [
    alert.cpa !== undefined && `CPA ${distance(alert.cpa)}`,
    alert.tcpa !== undefined &&
      alert.tcpa >= 0 &&
      `TCPA ${duration(alert.tcpa)}`,
  ];
  const lines = [
    `COLLISION ALERT  ${name}`,
    motion.filter(Boolean).join("  "),
    approach.filter(Boolean).join("  "),
  ];
  return { lines: lines.filter(Boolean).map(line), small: false };
}
