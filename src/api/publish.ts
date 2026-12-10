import { rad } from "../geometry/angles.js";
import type { TrackerSnapshot } from "../tracker/tracker.js";

// Publishes sessions as Signal K deltas and notifications (SPEC.md §6.2).
// Angles are radians; pan and tilt are in the camera's own frame.

export interface PublishedDelta {
  updates: { values: { path: string; value: unknown }[] }[];
}

const NOTIFY: Partial<Record<TrackerSnapshot["state"], string>> = {
  lost: "warn",
  error: "warn",
  "out-of-range": "alert",
};

export class Publisher {
  /** Camera id to the notification currently raised for it. */
  private readonly raised = new Map<string, string>();

  constructor(private readonly send: (delta: PublishedDelta) => void) {}

  publish(s: TrackerSnapshot): void {
    const base = `sensors.cameraTracker.${s.cameraId}`;
    const aim = s.aim;
    const values: { path: string; value: unknown }[] = [
      { path: `${base}.state`, value: s.state },
      { path: `${base}.targetId`, value: s.target?.id ?? null },
      { path: `${base}.pan`, value: aim ? rad(aim.pan) : null },
      { path: `${base}.tilt`, value: aim ? rad(aim.tilt) : null },
      { path: `${base}.zoom`, value: aim?.zoom ?? null },
      { path: `${base}.bearing`, value: aim?.info.bearingTrue ?? null },
      { path: `${base}.range`, value: aim?.info.range ?? null },
      { path: `${base}.collisionAlert`, value: s.collisionAlert === true },
      { path: `${base}.manOverboard`, value: s.mob === true },
    ];
    this.notify(s, values);
    this.send({ updates: [{ values }] });
  }

  private notify(
    s: TrackerSnapshot,
    values: { path: string; value: unknown }[],
  ): void {
    const level = NOTIFY[s.state];
    const message = level
      ? `Camera ${s.cameraId}: ${s.error ?? s.state}`
      : undefined;
    if (this.raised.get(s.cameraId) === message) return;
    const path = `notifications.sensors.cameraTracker.${s.cameraId}`;
    if (message) {
      this.raised.set(s.cameraId, message);
      values.push({
        path,
        value: { state: level, method: ["visual"], message },
      });
    } else {
      this.raised.delete(s.cameraId);
      values.push({
        path,
        value: {
          state: "normal",
          method: [],
          message: `Camera ${s.cameraId}: ok`,
        },
      });
    }
  }
}
