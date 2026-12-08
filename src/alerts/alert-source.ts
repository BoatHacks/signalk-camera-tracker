import { isRecord, readLeaf, type DataApi } from "../signalk.js";
import type { TargetRef } from "../targets/target-source.js";

// Collision alerts as other plugins raise them on own ship, under
// `notifications.navigation.closestApproach.<target id>`: Collision Alerts
// names the target in `data.targetRef`, derived-data in `other`.

export const ALERT_RANK = {
  alert: 1,
  warn: 2,
  alarm: 3,
  emergency: 4,
} as const;

export type AlertLevel = keyof typeof ALERT_RANK;

export interface CollisionAlert {
  /** Identifies the alert: the target id in the notification path. */
  key: string;
  level: AlertLevel;
  target: Extract<TargetRef, { kind: "ais" | "fused" }>;
  /** Seconds to the closest point of approach, when the producer says. */
  tcpa?: number;
  /** Distance at the closest point of approach, metres. */
  cpa?: number;
  /** Acknowledged or silenced by the crew. */
  quiet: boolean;
}

const isLevel = (state: unknown): state is AlertLevel =>
  typeof state === "string" && Object.hasOwn(ALERT_RANK, state);

function targetOf(ref: unknown, key: string): CollisionAlert["target"] {
  const context = typeof ref === "string" ? ref : `vessels.${key}`;
  return context.startsWith("targets.")
    ? { kind: "fused", id: context.slice("targets.".length) }
    : { kind: "ais", id: context.replace(/^vessels\./, "") };
}

function parse(
  key: string,
  value: Record<string, unknown>,
  level: AlertLevel,
): CollisionAlert {
  const data = isRecord(value.data) ? value.data : {};
  const status = isRecord(value.status) ? value.status : {};
  return {
    key,
    level,
    target: targetOf(data.targetRef ?? value.other, key),
    ...(typeof data.tcpa === "number" && { tcpa: data.tcpa }),
    ...(typeof data.cpa === "number" && { cpa: data.cpa }),
    quiet: status.acknowledged === true || status.silenced === true,
  };
}

/** The alerts currently raised at `lowest` or above. */
export function readAlerts(
  data: DataApi,
  lowest: AlertLevel,
): CollisionAlert[] {
  const found: CollisionAlert[] = [];
  // Target ids may contain dots, which nest the tree.
  const walk = (node: unknown, path: string[]): void => {
    if (!isRecord(node)) return;
    const leaf = path.length ? readLeaf(node) : undefined;
    if (leaf) {
      const value = leaf.value;
      if (
        isRecord(value) &&
        isLevel(value.state) &&
        ALERT_RANK[value.state] >= ALERT_RANK[lowest]
      ) {
        found.push(parse(path.join("."), value, value.state));
      }
      return;
    }
    for (const [name, child] of Object.entries(node)) {
      walk(child, [...path, name]);
    }
  };
  walk(data.getSelfPath("notifications.navigation.closestApproach"), []);
  return found;
}
