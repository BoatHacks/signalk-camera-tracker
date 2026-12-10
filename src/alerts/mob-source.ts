import type { LatLon } from "../geometry/earth.js";
import { isRecord, readLeaf, type DataApi } from "../signalk.js";

// Man-overboard alarms (docs/plans/m14-man-overboard.md): Signal K server 2.38
// raises `notifications.mob.<id>` with state `emergency` and the position of
// the boat when the button was pressed; other sources raise a plain
// `notifications.mob`, perhaps without a position.

export interface MobAlarm {
  key: string;
  /** Where the person went in, when the alarm says. */
  position?: LatLon;
  /** When the alarm was last updated, milliseconds since the epoch. */
  at: number | undefined;
}

const ACTIVE = new Set(["alert", "warn", "alarm", "emergency"]);

function positionOf(value: Record<string, unknown>): LatLon | undefined {
  const data = isRecord(value.data) ? value.data : {};
  for (const candidate of [value.position, data.position]) {
    if (
      isRecord(candidate) &&
      typeof candidate.latitude === "number" &&
      typeof candidate.longitude === "number" &&
      Number.isFinite(candidate.latitude) &&
      Number.isFinite(candidate.longitude)
    ) {
      return { lat: candidate.latitude, lon: candidate.longitude };
    }
  }
  return undefined;
}

/** The man-overboard alarms currently raised. */
export function readMobs(data: DataApi): MobAlarm[] {
  const found: MobAlarm[] = [];
  const walk = (node: unknown, path: string[]): void => {
    if (!isRecord(node)) return;
    const leaf = readLeaf(node);
    if (leaf) {
      const value = leaf.value;
      if (
        isRecord(value) &&
        typeof value.state === "string" &&
        ACTIVE.has(value.state)
      ) {
        const position = positionOf(value);
        found.push({
          key: path.length ? path.join(".") : "mob",
          ...(position && { position }),
          at: leaf.timestampMs,
        });
      }
      return;
    }
    for (const [name, child] of Object.entries(node)) {
      walk(child, [...path, name]);
    }
  };
  walk(data.getSelfPath("notifications.mob"), []);
  return found;
}

/** The newest alarm; the last one listed among those without a time. */
export function newestMob(alarms: MobAlarm[]): MobAlarm | undefined {
  let best: MobAlarm | undefined;
  for (const alarm of alarms) {
    if (!best || (alarm.at ?? 0) >= (best.at ?? 0)) best = alarm;
  }
  return best;
}
