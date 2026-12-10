import type { CameraDriver } from "../camera/driver.js";
import type { DataApi } from "../signalk.js";
import type { TargetRef } from "../targets/target-source.js";
import type { CameraConfig, PluginSettings } from "../types.js";
import { ALERT_RANK, readAlerts, type CollisionAlert } from "./alert-source.js";
import { Siren } from "./siren.js";

// Decides what each camera does about collision alerts
// (docs/plans/m13-collision-alerts.md, "Behaviour").

/** Keep watching this long after the alert clears. */
const HOLD_MS = 30_000;
/** A vessel gone for this long sounds the siren again when it returns. */
const RETURN_MS = 5 * 60_000;
/** At most one siren per camera in this time. */
const SIREN_GAP_MS = 30_000;

/** What the user had a camera tracking. */
export interface UserTarget {
  ref: TargetRef;
  zoom?: number;
}

export interface ResponderHost {
  userTarget(cameraId: string): UserTarget | undefined;
  follow(cameraId: string, ref: TargetRef): Promise<void>;
  /** End the automatic session: back to `previous`, or else home. */
  release(cameraId: string, previous?: UserTarget): Promise<void>;
  /** Say an alert aloud, where the camera is set to. */
  announce?(
    cameraId: string,
    alert: CollisionAlert,
    now: number,
  ): Promise<void>;
  /** Stop saying a warning. */
  hush?(cameraId: string): void;
  /** A man-overboard alarm holds the camera: collision alerts wait. */
  blocked?(cameraId: string): boolean;
}

export interface ResponderDeps {
  data: DataApi;
  settings: PluginSettings;
  cameras: { config: CameraConfig; driver: CameraDriver }[];
  host: ResponderHost;
  onProblem?: (cameraId: string, message: string) => void;
}

interface Active {
  key: string;
  previous: UserTarget | undefined;
  clearedAt?: number;
}

interface State {
  config: CameraConfig;
  siren: Siren;
  active?: Active | undefined;
  /** Alerts the user overrode, with the level they had then. */
  dismissed: Map<string, number>;
  /** Alerts the siren has sounded for. */
  sounded: Map<string, { rank: number; seenAt: number }>;
  soundedAt?: number;
  /** Alerts spoken for, as for the siren. */
  spoken: Map<string, { rank: number; seenAt: number }>;
}

const urgency = (a: CollisionAlert, b: CollisionAlert) => {
  // A closest approach already behind is the least urgent.
  const time = (x: CollisionAlert) =>
    x.tcpa === undefined || x.tcpa < 0 ? Number.MAX_VALUE : x.tcpa;
  return ALERT_RANK[b.level] - ALERT_RANK[a.level] || time(a) - time(b);
};

export class AlertResponder {
  private readonly states = new Map<string, State>();

  constructor(private readonly deps: ResponderDeps) {
    for (const { config, driver } of deps.cameras) {
      const reported = new Set<string>();
      this.states.set(config.id, {
        config,
        siren: new Siren(driver, (message) => {
          if (reported.has(message)) return;
          reported.add(message);
          deps.onProblem?.(config.id, message);
        }),
        dismissed: new Map(),
        sounded: new Map(),
        spoken: new Map(),
      });
    }
  }

  /** Follow the best alert again at the next step, as after a man overboard. */
  refollow(cameraId: string): void {
    const active = this.states.get(cameraId)?.active;
    if (active) active.key = "";
  }

  /** The alert a camera is responding to. */
  target(cameraId: string): string | undefined {
    return this.states.get(cameraId)?.active?.key;
  }

  async reset(): Promise<void> {
    await Promise.all([...this.states.values()].map((s) => s.siren.reset()));
  }

  async step(now: number): Promise<void> {
    const alerts = readAlerts(this.deps.data, this.deps.settings.alertLevel);
    await Promise.all(
      [...this.states.values()]
        .filter((s) => s.config.trackAlerts)
        .map((s) => this.respond(s, alerts, now)),
    );
  }

  /** A command from the user wins over every alert raised at this moment. */
  userTookOver(cameraId: string): void {
    const state = this.states.get(cameraId);
    if (!state?.config.trackAlerts) return;
    for (const a of readAlerts(this.deps.data, this.deps.settings.alertLevel)) {
      state.dismissed.set(a.key, ALERT_RANK[a.level]);
    }
    state.active = undefined;
    void state.siren.silence();
  }

  dispose(): void {
    for (const state of this.states.values()) {
      state.active = undefined;
      void state.siren.silence();
    }
  }

  private async respond(
    state: State,
    alerts: CollisionAlert[],
    now: number,
  ): Promise<void> {
    const { id } = state.config;
    if (this.deps.host.blocked?.(id)) return;
    const raised = new Map(alerts.map((a) => [a.key, a]));
    for (const [key, rank] of state.dismissed) {
      const alert = raised.get(key);
      if (!alert || ALERT_RANK[alert.level] > rank) state.dismissed.delete(key);
    }
    for (const memory of [state.sounded, state.spoken]) {
      for (const [key, entry] of memory) {
        if (raised.has(key)) entry.seenAt = now;
        else if (now - entry.seenAt >= RETURN_MS) memory.delete(key);
      }
    }

    const open = alerts
      .filter((a) => !state.dismissed.has(a.key))
      .sort(urgency);
    const current = open.find((a) => a.key === state.active?.key);
    let best = open[0];
    // Never switch between alerts of the same level.
    if (
      best &&
      current &&
      ALERT_RANK[best.level] <= ALERT_RANK[current.level]
    ) {
      best = current;
    }

    if (best) {
      const follow = state.active?.key !== best.key;
      state.active = {
        key: best.key,
        previous: state.active
          ? state.active.previous
          : this.deps.host.userTarget(id),
      };
      if (follow) await this.deps.host.follow(id, best.target);
      const sirened = await this.sirenFor(state, best, now);
      await this.speechFor(state, best, now, sirened);
      return;
    }

    const active = state.active;
    if (!active) return;
    if (active.clearedAt === undefined) {
      active.clearedAt = now;
      await state.siren.silence();
    } else if (now - active.clearedAt >= HOLD_MS) {
      state.active = undefined;
      await this.deps.host.release(id, active.previous);
    }
  }

  /** Returns whether the siren was sounded now. */
  private async sirenFor(
    state: State,
    alert: CollisionAlert,
    now: number,
  ): Promise<boolean> {
    if (!state.config.siren) return false;
    if (alert.quiet) {
      await state.siren.silence();
      return false;
    }
    const rank = ALERT_RANK[alert.level];
    const before = state.sounded.get(alert.key);
    if (before && rank <= before.rank) return false;
    if (state.soundedAt !== undefined && now - state.soundedAt < SIREN_GAP_MS) {
      return false;
    }
    state.sounded.set(alert.key, { rank, seenAt: now });
    state.soundedAt = now;
    await state.siren.sound(this.deps.settings.sirenSeconds);
    return true;
  }

  /** One announcement for each alert and level; the siren, when it sounds, wins. */
  private async speechFor(
    state: State,
    alert: CollisionAlert,
    now: number,
    sirened: boolean,
  ): Promise<void> {
    if (!state.config.spokenWarnings) return;
    const { id } = state.config;
    if (alert.quiet) {
      this.deps.host.hush?.(id);
      return;
    }
    const rank = ALERT_RANK[alert.level];
    const before = state.spoken.get(alert.key);
    if (before && rank <= before.rank) return;
    state.spoken.set(alert.key, { rank, seenAt: now });
    if (sirened) return;
    await this.deps.host.announce?.(id, alert, now);
  }
}
