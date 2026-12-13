import {
  CameraError,
  type CameraCaps,
  type CameraDriver,
  type CameraPose,
} from "../camera/driver.js";
import { angularDistance } from "../geometry/angles.js";
import { computeAim, hfovAtZoom } from "../geometry/aim.js";
import type { PoseInfo, PoseSource } from "../pose/pose-source.js";
import type {
  TargetInfo,
  TargetRef,
  TargetSource,
} from "../targets/target-source.js";
import type {
  Aim,
  CameraConfig,
  PluginSettings,
  SessionState,
} from "../types.js";

// One tracker per camera: the state machine of SPEC.md §3 and a control loop
// that keeps the camera on a target (ARCHITECTURE.md §2.5).

export interface TrackerSnapshot {
  cameraId: string;
  state: SessionState;
  target?: Pick<
    TargetInfo,
    "kind" | "id" | "label" | "position" | "length" | "speed"
  >;
  aim?: Aim;
  /** Horizontal field of view at the aim's zoom, degrees. */
  hfov?: number;
  pose?: CameraPose;
  /** Whether roll and pitch are corrected for: only when "ok". */
  attitude?: PoseInfo["attitude"];
  /** Why the camera is not tracking, when it is not. */
  error?: string;
  /** A collision alert, not the user, chose the target. */
  collisionAlert?: boolean;
  /** A panorama round has the camera. */
  panorama?: boolean;
  /** A man-overboard alarm is in charge of the target. */
  mob?: boolean;
  /** An alarm is raised but the user has taken the camera. */
  mobPaused?: boolean;
  /** The camera has a white light the user may switch on. */
  lightable?: boolean;
  /** The white light is on. */
  lit?: boolean;
  /** "Follow the closest vessel" is in charge of the target. */
  followClosest?: boolean;
  /** The lookout round is in charge of the target. */
  lookout?: boolean;
  /** Zoom set by hand, as a fraction of the camera's range; absent = automatic. */
  fixedZoom?: number;
  /** The camera's picture carries a caption saying what it is doing. */
  captioned?: boolean;
  /** Video of a collision alert is being recorded. */
  recording?: boolean;
  /** The camera is restarting its PTZ drive and takes no moves. */
  recalibrating?: boolean;
  updatedAt: number;
}

export interface TrackerDeps {
  camera: CameraConfig;
  driver: CameraDriver;
  pose: PoseSource;
  targets: TargetSource;
  settings: PluginSettings;
  /** Data clock (milliseconds since the epoch); tests inject their own. */
  now?: () => number;
  /** Called when the state, target, aim or error changes. */
  onChange?: (snapshot: TrackerSnapshot) => void;
  /** Run the control loop on a timer after start(). Tests turn this off and call tick(). */
  autoRun?: boolean;
  /** True while the camera must be left alone. */
  paused?: () => boolean;
}

/** A hung control step older than this stops the camera. */
const WATCHDOG_MS = 5000;
/** A camera that has not obeyed a move after this long gets the command again. */
const REISSUE_MS = 3000;
/** Zoom changes smaller than this fraction do not trigger a new command. */
const ZOOM_DEADBAND = 0.08;
/** Extra margin on the estimated slew time when the camera gives no true feedback. */
const SLEW_MARGIN_MS = 500;
const ARRIVAL_DEADBAND_FACTOR = 2;

interface Command {
  pan: number;
  tilt: number;
  zoom: number;
  at: number;
  /** Estimated time the move takes, for cameras without true feedback. */
  slewMs: number;
  /** One step of a longer slew: more commands follow. */
  partial: boolean;
}

/** hfovAtZoom only uses the wide field of view. */
const NO_LIMITS = {
  panMin: 0,
  panMax: 0,
  tiltMin: 0,
  tiltMax: 0,
  zoomMin: 1,
  zoomMax: 1,
};

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

const limitStep = (from: number, to: number, max: number) =>
  from + Math.min(max, Math.max(-max, to - from));

export class Tracker {
  private state: SessionState = "idle";
  private ref: TargetRef | undefined;
  private target: TrackerSnapshot["target"];
  private aim: Aim | undefined;
  private poseSnapshot: CameraPose | undefined;
  private attitude: TrackerSnapshot["attitude"];
  private error: string | undefined;
  private lastCommand: Command | undefined;
  private lostSince: number | undefined;
  private ticking = false;
  private tickStartedAt = 0;
  private timer: NodeJS.Timeout | undefined;
  private watchdog: NodeJS.Timeout | undefined;
  private lastEmitted = "";
  private zoomFraction: number | undefined;
  private hfovWide: number | undefined;
  /** Bumped by start/stop and the watchdog: an older control step must not act. */
  private generation = 0;
  /** The move the camera is still carrying out. */
  private inFlight: Promise<void> | undefined;
  private moveError: unknown;
  private readonly now: () => number;

  constructor(private readonly deps: TrackerDeps) {
    this.now = deps.now ?? Date.now;
  }

  snapshot(): TrackerSnapshot {
    const s: TrackerSnapshot = {
      cameraId: this.deps.camera.id,
      state: this.state,
      updatedAt: this.now(),
    };
    if (this.target) s.target = this.target;
    if (this.aim) {
      s.aim = this.aim;
      if (this.hfovWide !== undefined) {
        s.hfov = hfovAtZoom(
          { ...NO_LIMITS, hfovWide: this.hfovWide },
          this.aim.zoom,
        );
      }
    }
    if (this.poseSnapshot) s.pose = this.poseSnapshot;
    if (this.attitude) s.attitude = this.attitude;
    if (this.error) s.error = this.error;
    return s;
  }

  /** @param zoom fixed zoom as a fraction of the camera's range; omit for automatic. */
  async start(ref: TargetRef, zoom?: number): Promise<void> {
    this.abandon();
    this.ref = ref;
    this.zoomFraction = zoom;
    this.target = undefined;
    this.aim = undefined;
    this.error = undefined;
    this.lastCommand = undefined;
    this.lostSince = undefined;
    this.state = "acquiring";
    this.emit();
    if (this.deps.autoRun !== false) this.schedule();
    await Promise.resolve();
  }

  /** Change between fixed and automatic zoom while tracking. */
  setZoom(zoom: number | undefined): void {
    this.zoomFraction = zoom;
    this.resend();
  }

  /** Command the camera again on the next step, however small the change. */
  resend(): void {
    if (this.lastCommand) this.lastCommand.partial = true;
  }

  /** Stop tracking, stop the camera and go idle. */
  async stop(): Promise<void> {
    this.unschedule();
    this.release();
    await this.safeStop();
    this.emit();
  }

  /** Stop tracking and send the camera to its home preset. */
  async home(): Promise<void> {
    this.unschedule();
    this.release();
    await this.safeStop();
    await this.gotoHome();
    this.emit();
  }

  dispose(): void {
    this.unschedule();
    this.release();
    void this.safeStop();
  }

  private abandon(): void {
    this.generation += 1;
    this.moveError = undefined;
  }

  private release(): void {
    this.abandon();
    this.ref = undefined;
    this.target = undefined;
    this.aim = undefined;
    this.attitude = undefined;
    this.error = undefined;
    this.lastCommand = undefined;
    this.lostSince = undefined;
    this.state = "idle";
  }

  private schedule(): void {
    this.unschedule();
    const period = Math.round(1000 / this.deps.settings.tickRateHz);
    this.timer = setInterval(() => void this.tick(), period);
    this.watchdog = setInterval(() => void this.checkWatchdog(), 1000);
  }

  private unschedule(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.timer = undefined;
    this.watchdog = undefined;
  }

  private async checkWatchdog(): Promise<void> {
    if (!this.ticking || Date.now() - this.tickStartedAt <= WATCHDOG_MS) return;
    this.ticking = false;
    this.abandon();
    this.lastCommand = undefined;
    this.state = "error";
    this.error = "control loop stalled";
    await this.safeStop();
    this.emit();
  }

  private async safeStop(): Promise<void> {
    try {
      await this.deps.driver.stop();
    } catch {
      // The camera may be unreachable; nothing more can be done.
    }
  }

  private async gotoHome(): Promise<void> {
    const preset = this.deps.camera.homePreset;
    if (!preset) return;
    try {
      await this.deps.driver.gotoPreset(preset);
    } catch {
      // Best effort: tracking is already released.
    }
  }

  /** One control step. Never throws; overlapping calls are skipped. */
  async tick(): Promise<void> {
    if (!this.ref || this.state === "idle" || this.ticking) return;
    if (this.deps.paused?.()) return;
    this.ticking = true;
    this.tickStartedAt = Date.now();
    const generation = this.generation;
    try {
      await this.step(this.ref);
    } catch (e) {
      if (generation === this.generation) await this.fail(e);
    } finally {
      this.ticking = false;
    }
  }

  private async fail(e: unknown): Promise<void> {
    // The camera may still be carrying out the last command.
    const commanded = this.lastCommand !== undefined;
    this.lastCommand = undefined;
    this.state = "error";
    this.error =
      e instanceof CameraError
        ? e.message
        : e instanceof Error
          ? e.message
          : "unexpected error";
    this.emit();
    if (commanded) await this.safeStop();
  }

  /** Hold the camera (stop it once) in a non-tracking state. */
  private async hold(state: SessionState, error?: string): Promise<void> {
    const changed = this.state !== state || this.error !== error;
    if (changed || this.lastCommand) await this.safeStop();
    this.lastCommand = undefined;
    this.state = state;
    this.error = error;
    this.emit();
  }

  private deadBand(caps: CameraCaps, zoom: number): number {
    const { deadBandFovFraction, deadBandMinDegrees } = this.deps.settings;
    return Math.max(
      deadBandMinDegrees,
      deadBandFovFraction * hfovAtZoom(caps.limits, zoom),
    );
  }

  private async step(ref: TargetRef): Promise<void> {
    const now = this.now();
    const { camera, driver, settings } = this.deps;

    const pose = this.deps.pose.read(now);
    if (!pose.ok) {
      this.lostSince = undefined;
      await this.hold("error", `own ship data unavailable (${pose.reason})`);
      return;
    }

    const target = this.deps.targets.read(ref, now);
    if (!target.ok) {
      this.aim = undefined;
      this.lostSince ??= now;
      if (now - this.lostSince >= settings.lostToHomeSeconds * 1000) {
        this.unschedule();
        this.release();
        await this.safeStop();
        await this.gotoHome();
        this.emit();
        return;
      }
      await this.hold("lost", `target ${target.reason}`);
      this.error = undefined; // lost is a state of its own, not an error
      this.emit();
      return;
    }
    this.lostSince = undefined;
    const attitudeChanged = this.attitude !== pose.info.attitude;
    this.attitude = pose.info.attitude;
    this.target = {
      kind: target.target.kind,
      id: target.target.id,
      label: target.target.label,
      position: target.target.position,
      ...(target.target.speed !== undefined && {
        speed: target.target.speed,
      }),
      ...(target.target.length !== undefined && {
        length: target.target.length,
      }),
    };

    const height = camera.mounting.height ?? this.deps.pose.airHeight();
    if (height === undefined) {
      await this.hold(
        "error",
        "camera height unknown (set the mounting height or publish design.airHeight)",
      );
      return;
    }

    const generation = this.generation;
    const caps = await driver.caps();
    if (generation !== this.generation) return;
    this.throwMoveError();
    const computed = computeAim({
      own: pose.pose,
      target: target.target,
      mounting: camera.mounting,
      cameraHeight: height,
      limits: caps.limits,
      settings,
    });
    const { zoomMin, zoomMax } = caps.limits;
    const aim =
      this.zoomFraction === undefined
        ? computed
        : {
            ...computed,
            zoom: zoomMin + this.zoomFraction * (zoomMax - zoomMin),
          };
    this.aim = aim;
    this.hfovWide = caps.limits.hfovWide;

    // Read the camera back when it gives true feedback and we have commanded it.
    let cameraPose: CameraPose | undefined;
    if (caps.feedback === "true" && this.lastCommand) {
      cameraPose = await driver.pose();
      if (generation !== this.generation) return;
      this.poseSnapshot = cameraPose;
    }

    const busy = this.inFlight !== undefined;
    const last = this.lastCommand;
    const band = this.deadBand(caps, last?.zoom ?? aim.zoom);
    const moved =
      !last ||
      last.partial ||
      angularDistance(aim.pan, last.pan) > band ||
      Math.abs(aim.tilt - last.tilt) > band ||
      Math.abs(aim.zoom - last.zoom) / last.zoom > ZOOM_DEADBAND;
    const ignored =
      !!last &&
      !!cameraPose &&
      !cameraPose.moving &&
      now - last.at > REISSUE_MS &&
      (angularDistance(cameraPose.pan, last.pan) >
        band * ARRIVAL_DEADBAND_FACTOR ||
        Math.abs(cameraPose.tilt - last.tilt) > band * ARRIVAL_DEADBAND_FACTOR);

    let commanded = false;
    if (!busy && (moved || ignored)) {
      const from = cameraPose ?? (await driver.pose().catch(() => undefined));
      if (generation !== this.generation) return;
      const max = caps.maxStepDegrees;
      const pan =
        from && max !== undefined ? limitStep(from.pan, aim.pan, max) : aim.pan;
      const tilt =
        from && max !== undefined
          ? limitStep(from.tilt, aim.tilt, max)
          : aim.tilt;
      const dPan = from ? Math.abs(from.pan - pan) : 180;
      const dTilt = from ? Math.abs(from.tilt - tilt) : 90;
      this.lastCommand = {
        pan,
        tilt,
        zoom: aim.zoom,
        at: now,
        slewMs:
          Math.max(dPan / caps.maxPanSpeed, dTilt / caps.maxTiltSpeed) * 1000 +
          SLEW_MARGIN_MS,
        partial: pan !== aim.pan || tilt !== aim.tilt,
      };
      commanded = true;
      await this.send({ pan, tilt, zoom: aim.zoom });
      if (generation !== this.generation) return;
    }

    // Arrival decides acquiring -> tracking.
    const cmd = this.lastCommand;
    let arrived = false;
    if (cmd && !commanded && !cmd.partial && this.inFlight === undefined) {
      arrived = cameraPose
        ? angularDistance(cameraPose.pan, cmd.pan) <=
            band * ARRIVAL_DEADBAND_FACTOR &&
          Math.abs(cameraPose.tilt - cmd.tilt) <= band * ARRIVAL_DEADBAND_FACTOR
        : now - cmd.at >= cmd.slewMs;
    }

    const previous = this.state;
    if (!aim.reachable) this.state = "out-of-range";
    else if (previous === "tracking" || arrived) this.state = "tracking";
    else this.state = "acquiring";
    this.error = undefined;
    if (commanded || this.state !== previous || attitudeChanged) this.emit();
  }

  /**
   * Start a move without waiting for it to finish: some cameras answer only when
   * they have arrived. Failures that are immediate throw here, later ones are
   * reported by the next control step.
   */
  private async send(target: {
    pan: number;
    tilt: number;
    zoom: number;
  }): Promise<void> {
    const generation = this.generation;
    const done: Promise<void> = this.deps.driver
      .moveAbsolute(target)
      .catch((e: unknown) => {
        if (generation === this.generation) this.moveError = e;
      })
      .finally(() => {
        if (this.inFlight === done) this.inFlight = undefined;
      });
    this.inFlight = done;
    await Promise.race([done, nextTurn()]);
    this.throwMoveError();
  }

  private throwMoveError(): void {
    const e = this.moveError;
    if (e === undefined) return;
    this.moveError = undefined;
    throw e instanceof Error ? e : new Error("camera move failed");
  }

  private emit(): void {
    const snap = this.snapshot();
    const key = JSON.stringify({
      s: snap.state,
      e: snap.error,
      r: snap.attitude,
      t: snap.target?.id,
      a: snap.aim && [
        snap.aim.pan.toFixed(1),
        snap.aim.tilt.toFixed(1),
        snap.aim.zoom.toFixed(2),
        snap.aim.reason,
      ],
    });
    if (key === this.lastEmitted) return;
    this.lastEmitted = key;
    this.deps.onChange?.(snap);
  }
}
