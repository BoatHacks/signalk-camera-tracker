import { Pictures } from "../snapshots/pictures.js";
import { PictureStore } from "../snapshots/store.js";
import { VideoRecorder, type RecordingMeta } from "../video/recorder.js";
import { Captions, type CaptionStore } from "../caption/captions.js";
import { composeCaption } from "../caption/compose.js";
import { AlertResponder, type UserTarget } from "../alerts/alert-responder.js";
import { parseTrackRequest } from "../api/requests.js";
import type { CameraDriver } from "../camera/driver.js";
import { solvePanZero, type PanZeroSolution } from "../geometry/calibration.js";
import { PoseSource } from "../pose/pose-source.js";
import { isRecord, numberLeaf, readLeaf, type DataApi } from "../signalk.js";
import {
  TargetSource,
  type Candidate,
  type TargetRef,
} from "../targets/target-source.js";
import type { CameraConfig, Mounting, PluginSettings } from "../types.js";
import { keyOf, nextClosest, type Followed } from "./closest.js";
import { selectRound } from "./lookout.js";
import { newestMob, readMobs } from "../alerts/mob-source.js";
import { distance, initialBearing, type LatLon } from "../geometry/earth.js";
import type { Phrase, PhraseLibrary } from "../audio/phrases.js";
import {
  composeMob,
  composeSpeech,
  inQuietHours,
  renderSpeech,
  type FragmentLibrary,
} from "../audio/speech.js";
import type { CollisionAlert } from "../alerts/alert-source.js";
import { ALERT_RANK, readAlerts } from "../alerts/alert-source.js";
import { wrapPi, deg } from "../geometry/angles.js";
import { Tracker, type TrackerSnapshot } from "./tracker.js";
import { cameraView, inView } from "../geometry/view.js";
import { listWaypoints, type WaypointSource } from "../targets/waypoints.js";
import {
  builtInViews,
  canTurnTo,
  viewAt,
  type BuiltInView,
} from "../views/geometry.js";
import { ViewStore, type ViewFile } from "../views/store.js";

// Owns one driver and one tracker per configured camera, and remembers what is
// being tracked when "resume tracking" is on (SPEC.md §8).

/** Where sessions are kept across restarts. */
export interface SessionStore {
  load(): unknown;
  save(value: unknown): void;
}

export interface SessionManagerDeps {
  /** Where saved pictures go; without it none are taken. */
  pictureDir?: string;
  /** Where videos of collision alerts go; without it none are made. */
  videoDir?: string;
  /** Replaces the ffmpeg process of the recorder, for tests. */
  videoSpawn?: ConstructorParameters<typeof VideoRecorder>[0]["spawn"];
  /** Free space where pictures go; read from the disk when absent. */
  freeBytes?: () => Promise<number>;
  /** Named in each picture as the software that wrote it. */
  software?: string;
  /** Where to note what a picture caption changed. */
  captionStore?: CaptionStore;
  /** Where saved views are kept. */
  viewStore?: ViewFile;
  /** Where to read the waypoints from. */
  waypoints?: WaypointSource;
  /** The recorded phrases of the loudhailer. */
  phrases?: PhraseLibrary;
  /** The fragments of the spoken warnings. */
  fragments?: FragmentLibrary;
  settings: PluginSettings;
  data: DataApi;
  createDriver: (camera: CameraConfig) => CameraDriver;
  publish: (snapshot: TrackerSnapshot) => void;
  store?: SessionStore;
  /** Persist a camera whose mounting was calibrated. */
  saveMounting?: (camera: CameraConfig) => void;
  /** Persist a camera's "follow the closest vessel" switch. */
  saveFollow?: (camera: CameraConfig) => void;
  /** Something about a camera that the user should know. */
  onProblem?: (cameraId: string, message: string) => void;
  now?: () => number;
  autoRun?: boolean;
}

/** What clients may know about a camera: no address and no credentials. */
export interface CameraSummary {
  id: string;
  name: string;
  backend: CameraConfig["backend"];
  hasPassword: boolean;
  homePreset?: string;
  /** The camera can restart its PTZ drive. */
  canRecalibrate: boolean;
  mounting: Mounting;
  session: TrackerSnapshot;
}

/** A manual move that is not renewed within this time is stopped. */
const JOG_TIMEOUT_MS = 1500;
const ALERT_POLL_MS = 1000;
const SECOND_PICTURE_MS = 30_000;
/** A restart the camera refuses fails within this; later it runs on alone. */
const RESTART_REPORT_MS = 3000;

/** A request that cannot be carried out in the current situation. */
export class UnavailableError extends Error {}

/** What a request names does not exist. */
export class NotFoundError extends UnavailableError {}

/** Default for the view buttons: degrees below horizontal. */
const VIEW_DOWN_ANGLE = 20;

/** One place or vessel in the picture. */
export interface InViewItem {
  kind: "ais" | "fused" | "position";
  id: string;
  label: string;
  range: number;
  /** True, radians. */
  bearing: number;
  /** Across the picture, 0 (left) to 1 (right). */
  x: number;
  speed?: number;
  position?: { lat: number; lon: number };
}

export interface InView {
  /** The middle of the picture: true bearing and depression, radians. */
  centre: { bearing: number; depression: number };
  /** Degrees. */
  hfov: number;
  vfov: number;
  items: InViewItem[];
}

export interface ViewList {
  builtIn: { id: string; name: string; reachable: boolean }[];
  saved: { name: string }[];
}

export interface Calibration extends PanZeroSolution {
  applied: boolean;
}

export interface ZoomInfo {
  /** Magnification now, and the camera's range. */
  zoom: number;
  min: number;
  max: number;
}

/** A lookout camera gives up on a vessel it cannot reach by this time. */
const ACQUIRE_TIMEOUT_MS = 30_000;

/** What "track with all cameras" did for one camera. */
export interface TrackAllResult {
  id: string;
  outcome: "tracking" | "waiting" | "failed";
  message?: string;
}

/** A man-overboard alarm holding a camera. */
interface MobClaim {
  key: string;
  position: LatLon;
  /** What the user had the camera tracking before. */
  previous: UserTarget | undefined;
  /** The user took the camera; the way back is offered. */
  paused: boolean;
  light: boolean;
  lit: boolean;
}

/** A swing of the boat larger than this (2 degrees) during a move is aimed again. */
const PANORAMA_SWING = (2 * Math.PI) / 180;

/** Zoom for a man overboard: moderate, so that drift stays in the picture. */
const MOB_ZOOM = 0.25;

interface Round {
  queue: Candidate[];
  current?: { started: number; arrived?: number };
  /** Gone home because nobody qualifies. */
  waiting?: boolean;
}

/** The album gives up on a vessel the camera has not reached by then. */
const ALBUM_ARRIVE_MS = 30_000;
const KNOT = 1852 / 3600;

/** A pause between two phrases of the loudhailer. */
const SPEAK_GAP_MS = 1000;

interface Entry {
  jogTimer?: NodeJS.Timeout;
  /** Zoom set by hand; used for every target until automatic zoom returns. */
  fixedZoom?: number;
  recalibrating?: boolean;
  config: CameraConfig;
  driver: CameraDriver;
  tracker: Tracker;
}

export class SessionManager {
  private readonly entries = new Map<string, Entry>();
  private readonly targets: TargetSource;
  private readonly pose: PoseSource;
  private readonly remembered = new Map<string, UserTarget>();
  private readonly now: () => number;
  /** Cameras whose target the plugin chose, and why. */
  private readonly automatic = new Map<
    string,
    "alert" | "closest" | "lookout" | "album" | "mob" | "panorama"
  >();
  /** Each lookout camera's round: who is still to be visited, and who now. */
  private readonly rounds = new Map<string, Round>();
  /** Cameras where a command of the user holds back "follow the closest". */
  private readonly paused = new Set<string>();
  private readonly followed = new Map<string, Followed>();
  private readonly alerts: AlertResponder;
  private alertTimer?: NodeJS.Timeout;
  private polling = false;

  private readonly captions: Captions;
  readonly pictures: Pictures | undefined;
  readonly video: VideoRecorder | undefined;
  private readonly viewStore: ViewStore;
  /** Pictures of the alert a camera is on: how many, and when the first was. */
  private readonly shots = new Map<
    string,
    { key: string; count: number; at: number }
  >();
  private shooting: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: SessionManagerDeps) {
    const { settings, data } = deps;
    this.now = deps.now ?? Date.now;
    this.targets = new TargetSource(data, settings);
    this.pose = new PoseSource(data, settings);
    this.viewStore = new ViewStore(
      deps.viewStore,
      settings.cameras.map((c) => c.id),
    );
    for (const config of settings.cameras) {
      const driver = deps.createDriver(config);
      const tracker = new Tracker({
        camera: config,
        driver,
        pose: this.pose,
        targets: this.targets,
        settings,
        now: this.now,
        onChange: (s) => this.changed(s),
        paused: () => this.entries.get(config.id)?.recalibrating === true,
        ...(deps.autoRun !== undefined && { autoRun: deps.autoRun }),
      });
      this.entries.set(config.id, { config, driver, tracker });
    }
    if (deps.pictureDir !== undefined) {
      this.pictures = new Pictures(
        new PictureStore(deps.pictureDir, {
          maxBytes: settings.pictureMaxGigabytes * 1024 ** 3,
          maxDays: settings.pictureMaxDays,
          now: this.now,
          ...(deps.freeBytes && { freeBytes: deps.freeBytes }),
        }),
        data,
        deps.software ?? "signalk-camera-tracker",
        this.now,
      );
    }
    if (deps.videoDir !== undefined) {
      this.video = new VideoRecorder({
        dir: deps.videoDir,
        maxBytes: settings.videoMaxGigabytes * 1024 ** 3,
        now: this.now,
        ...(deps.videoSpawn && { spawn: deps.videoSpawn }),
        ...(deps.onProblem && { onProblem: deps.onProblem }),
      });
    }
    this.captions = new Captions(
      [...this.entries].map(([id, { driver }]) => ({ id, driver })),
      deps.captionStore,
      deps.onProblem,
    );
    this.alerts = new AlertResponder({
      data,
      settings,
      cameras: [...this.entries.values()],
      host: {
        userTarget: (id) => this.remembered.get(id),
        follow: (id, ref) => this.follow(id, ref, "alert"),
        release: (id, previous) => this.release(id, previous),
        announce: (id, alert, now) => this.announce(id, alert, now),
        hush: (id) => this.hush(id),
        blocked: (id) => this.mobHeld(id),
      },
      ...(deps.onProblem && { onProblem: deps.onProblem }),
    });
  }

  private changed(snapshot: TrackerSnapshot): void {
    // A tracker goes idle by itself when it gives up on a lost target. After
    // an automatic session the user's own target stays remembered.
    if (snapshot.state === "idle" && !this.automatic.delete(snapshot.cameraId))
      this.forget(snapshot.cameraId);
    this.deps.publish(this.view(snapshot));
  }

  private view(snapshot: TrackerSnapshot): TrackerSnapshot {
    const id = snapshot.cameraId;
    const entry = this.entries.get(id);
    return {
      ...snapshot,
      ...(entry?.fixedZoom !== undefined && { fixedZoom: entry.fixedZoom }),
      ...(entry?.recalibrating && { recalibrating: true }),
      ...(this.captions.visible(id) && { captioned: true }),
      ...(this.video?.isRecording(id) && { recording: true }),
      ...(this.automatic.get(id) === "alert" && { collisionAlert: true }),
      ...(this.following(id) && { followClosest: true }),
      ...(this.lookingOut(id) && { lookout: true }),
      ...(this.automatic.get(id) === "panorama" && { panorama: true }),
      ...(this.mobHeld(id) && { mob: true }),
      ...(this.mobClaims.get(id)?.paused && { mobPaused: true }),
      ...(this.mobClaims.get(id)?.light && { lightable: true }),
      ...(this.mobClaims.get(id)?.lit && { lit: true }),
    };
  }

  private following(id: string): boolean {
    return (
      this.entries.get(id)?.config.followClosest === true &&
      !this.paused.has(id)
    );
  }

  private lookingOut(id: string): boolean {
    return (
      this.entries.get(id)?.config.lookout === true && !this.paused.has(id)
    );
  }

  private async follow(
    id: string,
    ref: TargetRef,
    why: "alert" | "closest" | "lookout" | "album" | "mob",
    zoom?: number,
  ): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.endJog(entry);
    this.automatic.set(id, why);
    await entry.tracker.start(ref, zoom ?? entry.fixedZoom);
    this.deps.publish(this.view(entry.tracker.snapshot()));
  }

  private async release(id: string, previous?: UserTarget): Promise<void> {
    const entry = this.entries.get(id);
    // Nothing to do if the tracker already gave up and nothing came before.
    if (!entry || (!this.automatic.delete(id) && !previous)) return;
    // Following the closest vessel or the lookout takes over from here by itself.
    this.followed.delete(id);
    this.rounds.delete(id);
    if (previous) await entry.tracker.start(previous.ref, previous.zoom);
    else if (!this.following(id) && !this.lookingOut(id)) {
      await entry.tracker.home();
    }
    this.deps.publish(entry.tracker.snapshot());
  }

  /** The alert a camera is responding to. */
  alertTarget(id: string): string | undefined {
    return this.alerts.target(id);
  }

  private async followClosest(now: number): Promise<void> {
    const ids = [...this.entries.keys()].filter(
      (id) =>
        this.following(id) &&
        this.alerts.target(id) === undefined &&
        !this.mobHeld(id),
    );
    if (!ids.length) return;
    const candidates = this.targets.listCandidates(now);
    for (const id of ids) {
      const current =
        this.automatic.get(id) === "closest"
          ? this.followed.get(id)
          : undefined;
      const next = nextClosest(candidates, current, now);
      if (!next || (current && keyOf(next) === current.key)) continue;
      this.followed.set(id, { key: keyOf(next), since: now });
      await this.follow(id, { kind: next.kind, id: next.id }, "closest");
    }
  }

  async setFollowClosest(id: string, enabled: boolean): Promise<void> {
    const { config, tracker } = this.entry(id);
    config.followClosest = enabled;
    if (enabled) {
      config.lookout = false;
      this.rounds.delete(id);
    }
    this.paused.delete(id);
    this.followed.delete(id);
    this.deps.saveFollow?.(config);
    if (enabled) {
      this.forget(id);
      await this.followClosest(this.now());
    } else if (this.automatic.get(id) === "closest") {
      this.automatic.delete(id);
      await tracker.stop();
    }
    this.deps.publish(this.view(tracker.snapshot()));
  }

  /** Which vessels a lookout camera visits next: a new round, from the data now. */
  private async newRound(id: string, now: number): Promise<Candidate[]> {
    const entry = this.entry(id);
    const { limits } = await entry.driver.caps();
    const own = this.pose.read(now);
    const alerts = new Map(
      readAlerts(this.deps.data, this.deps.settings.alertLevel).map((a) => [
        a.target.id,
        {
          rank: ALERT_RANK[a.level],
          ...(a.tcpa !== undefined && { tcpa: a.tcpa }),
        },
      ]),
    );
    const { settings } = this.deps;
    return selectRound(this.targets.listCandidates(now), {
      rangeMetres: settings.lookoutRangeMetres,
      max: settings.lookoutMaxVessels,
      alerts,
      // Without a heading nobody can tell: leave it to the tracker.
      canReach: (c) =>
        !own.ok ||
        canTurnTo(
          entry.config.mounting,
          limits,
          deg(wrapPi(c.bearing - own.pose.heading)),
        ),
    });
  }

  private async lookoutAdvance(
    id: string,
    round: Round,
    now: number,
  ): Promise<void> {
    const entry = this.entry(id);
    delete round.current;
    let next = round.queue.shift();
    if (!next) {
      round.queue = await this.newRound(id, now);
      next = round.queue.shift();
    }
    if (!next) {
      // Nobody to look at: home, once, and look again at every step.
      if (!round.waiting) {
        round.waiting = true;
        this.automatic.delete(id);
        await entry.tracker.home();
        this.deps.publish(this.view(entry.tracker.snapshot()));
      }
      return;
    }
    round.waiting = false;
    round.current = { started: now };
    await this.follow(id, { kind: next.kind, id: next.id }, "lookout");
  }

  private async lookoutStep(now: number): Promise<void> {
    for (const id of this.entries.keys()) {
      if (
        !this.lookingOut(id) ||
        this.alerts.target(id) !== undefined ||
        this.mobHeld(id)
      )
        continue;
      let round = this.rounds.get(id);
      if (!round) {
        round = { queue: [] };
        this.rounds.set(id, round);
      }
      const { current } = round;
      if (current && this.automatic.get(id) === "lookout") {
        const state = this.entry(id).tracker.snapshot().state;
        if (state === "tracking" && current.arrived === undefined) {
          current.arrived = now;
        }
        const failed = ["lost", "idle", "out-of-range", "error", "offline"];
        const gone = failed.includes(state);
        const slow =
          current.arrived === undefined &&
          now - current.started >= ACQUIRE_TIMEOUT_MS;
        const done =
          current.arrived !== undefined &&
          now - current.arrived >=
            this.deps.settings.lookoutDwellSeconds * 1000;
        if (!gone && !slow && !done) continue;
      }
      await this.lookoutAdvance(id, round, now);
    }
  }

  private readonly speaking = new Map<
    string,
    { phrase: string; abort: AbortController; warning: boolean }
  >();
  /** Playing now, to wait for when a warning cuts in. */
  private readonly speaks = new Map<string, Promise<void>>();
  private readonly spokeAt = new Map<string, number>();

  private beginSpeech(
    id: string,
    audio: Buffer,
    label: string,
    warning: boolean,
  ): void {
    const { config, driver } = this.entry(id);
    const abort = new AbortController();
    this.speaking.set(id, { phrase: label, abort, warning });
    const run = driver.speak!(audio, {
      volume: config.speakerVolume ?? 30,
      signal: abort.signal,
    })
      .catch((e: unknown) => {
        this.deps.onProblem?.(
          id,
          `loudhailer: ${e instanceof Error ? e.message : String(e)}`,
        );
      })
      .finally(() => {
        if (this.speaking.get(id)?.abort === abort) this.speaking.delete(id);
        if (this.speaks.get(id) === run) this.speaks.delete(id);
        this.spokeAt.set(id, this.now());
      });
    this.speaks.set(id, run);
  }

  /** Say a collision alert aloud, cutting in on a phrase if need be. */
  private async announce(
    id: string,
    alert: CollisionAlert,
    now: number,
  ): Promise<void> {
    const { config, driver } = this.entry(id);
    if (!config.spokenWarnings || !driver.speak) return;
    const { settings } = this.deps;
    if (
      inQuietHours(
        new Date(now).getHours(),
        settings.speechQuietFromHour,
        settings.speechQuietToHour,
      )
    ) {
      return;
    }
    if (!(await driver.hasSpeaker?.()) || !this.deps.fragments) return;
    const found = this.targets
      .listCandidates(now)
      .find((c) => c.id === alert.target.id);
    const own = this.pose.read(now);
    const ids = composeSpeech({
      level: alert.level,
      kind: alert.target.kind,
      ...(found && {
        rangeMetres: found.range,
        ...(own.ok && {
          relativeBearing: wrapPi(found.bearing - own.pose.heading),
        }),
      }),
    });
    await this.say(id, ids);
  }

  /** Say fragments aloud, cutting in on a phrase if need be. */
  private async say(id: string, ids: string[]): Promise<void> {
    if (!this.deps.fragments) return;
    const audio = await renderSpeech(ids, this.deps.fragments);
    if (!audio) {
      this.deps.onProblem?.(id, "spoken warnings: audio fragments are missing");
      return;
    }
    this.speaking.get(id)?.abort.abort();
    await this.speaks.get(id);
    this.beginSpeech(id, audio, "warning", true);
  }

  private hush(id: string): void {
    const playing = this.speaking.get(id);
    if (playing?.warning) playing.abort.abort();
  }

  /** What the loudhailer of a camera offers, and what it is playing. */
  async loudhailer(id: string): Promise<{
    enabled: boolean;
    speaking?: string;
    phrases: Phrase[];
  }> {
    const { config, driver } = this.entry(id);
    const speaking = this.speaking.get(id)?.phrase;
    return {
      enabled:
        config.loudhailer === true && (await driver.hasSpeaker?.()) === true,
      ...(speaking && { speaking }),
      phrases: this.deps.phrases?.list() ?? [],
    };
  }

  /** Start playing a phrase; it plays on while this returns. */
  async speak(id: string, phraseId: string): Promise<void> {
    const { config, driver } = this.entry(id);
    const audio = await this.deps.phrases?.audio(phraseId);
    if (!audio) throw new NotFoundError(`no phrase "${phraseId}"`);
    if (!config.loudhailer) {
      throw new UnavailableError("the loudhailer is off for this camera");
    }
    if (!(await driver.hasSpeaker?.()) || !driver.speak) {
      throw new UnavailableError("the camera has no speaker");
    }
    if (this.speaking.has(id)) {
      throw new UnavailableError("already playing a phrase");
    }
    const last = this.spokeAt.get(id);
    if (last !== undefined && this.now() - last < SPEAK_GAP_MS) {
      throw new UnavailableError("wait a moment before the next phrase");
    }
    this.beginSpeech(id, audio, phraseId, false);
  }

  stopSpeaking(id: string): Promise<void> {
    this.speaking.get(id)?.abort.abort();
    return Promise.resolve();
  }

  /** Switch the lookout round on or off; it replaces following the closest vessel. */
  async setLookout(id: string, enabled: boolean): Promise<void> {
    const { config, tracker } = this.entry(id);
    config.lookout = enabled;
    this.paused.delete(id);
    this.rounds.delete(id);
    if (enabled) {
      config.followClosest = false;
      this.followed.delete(id);
    }
    this.deps.saveFollow?.(config);
    if (enabled) {
      this.forget(id);
      if (this.automatic.get(id) === "closest") this.automatic.delete(id);
      if (this.alerts.target(id) === undefined)
        await this.lookoutStep(this.now());
    } else if (this.automatic.get(id) === "lookout") {
      this.automatic.delete(id);
      await tracker.stop();
    }
    this.deps.publish(this.view(tracker.snapshot()));
  }

  /** Go on to the next vessel of the round now, resuming a paused round. */
  async lookoutNext(id: string): Promise<void> {
    const { config, tracker } = this.entry(id);
    this.ready(this.entry(id));
    if (!config.lookout) throw new UnavailableError("the lookout round is off");
    if (this.alerts.target(id) !== undefined) {
      throw new UnavailableError("a collision alert has the camera");
    }
    this.paused.delete(id);
    let round = this.rounds.get(id);
    if (!round) {
      round = { queue: [] };
      this.rounds.set(id, round);
    }
    await this.lookoutAdvance(id, round, this.now());
    this.deps.publish(this.view(tracker.snapshot()));
  }

  private readonly panoramas = new Map<
    string,
    { nextAt?: number; running?: Promise<void> }
  >();

  /** Anchored: the server says so, or an anchor alarm has set the anchor. */
  private anchored(): boolean {
    const state = readLeaf(this.deps.data.getSelfPath("navigation.state"));
    if (state?.value === "anchored") return true;
    const anchor = readLeaf(
      this.deps.data.getSelfPath("navigation.anchor.position"),
    );
    return isRecord(anchor?.value);
  }

  /** Nothing has the camera: no session, alert, alarm or automatic mode. */
  private free(id: string): boolean {
    return (
      this.entry(id).tracker.snapshot().state === "idle" &&
      !this.automatic.has(id) &&
      !this.following(id) &&
      !this.lookingOut(id) &&
      this.alerts.target(id) === undefined &&
      !this.mobHeld(id)
    );
  }

  /** Panorama mode: a round of the true bearings at anchor, every interval. */
  private panoramaStep(now: number): void {
    if (!this.pictures || !this.anchored()) return;
    for (const [id, { config }] of this.entries) {
      if (!config.panorama) continue;
      const state = this.panoramas.get(id) ?? {};
      if (state.running) continue;
      if (state.nextAt !== undefined && now < state.nextAt) continue;
      if (this.isNight() && config.panoramaNight !== "camera") continue;
      if (!this.free(id)) continue;
      this.startPanorama(id);
    }
  }

  /** Start a round in the background; the next timed one is an interval away. */
  private startPanorama(id: string): void {
    let state = this.panoramas.get(id);
    if (!state) {
      state = {};
      this.panoramas.set(id, state);
    }
    const mine = state;
    mine.nextAt =
      this.now() + this.deps.settings.panoramaIntervalMinutes * 60_000;
    const run = this.panoramaRound(id).finally(() => {
      delete mine.running;
    });
    mine.running = run;
    this.shooting = Promise.all([this.shooting, run]);
  }

  /** One round on request: whatever the switch, the anchor or the night. */
  panoramaNow(id: string): void {
    const entry = this.entry(id);
    this.ready(entry);
    if (!this.pictures) throw new UnavailableError("nowhere to keep pictures");
    if (!this.free(id) || this.panoramas.get(id)?.running) {
      throw new UnavailableError(
        "the camera is busy; stop what it is doing first",
      );
    }
    this.startPanorama(id);
    this.deps.publish(this.view(entry.tracker.snapshot()));
  }

  /** The directions, one after the other, until the user or an alert takes the camera. */
  private async panoramaRound(id: string): Promise<void> {
    const { config, driver, tracker } = this.entry(id);
    this.automatic.set(id, "panorama");
    this.deps.publish(this.view(tracker.snapshot()));
    const step = this.deps.settings.panoramaStepDegrees;
    const mine = () => this.automatic.get(id) === "panorama";
    try {
      const { limits } = await driver.caps();
      for (let bearing = 0; bearing < 360 && mine(); bearing += step) {
        // The boat may swing while the camera turns: aim again until the
        // heading at the end of the move is the one it was aimed with.
        let aimed: number | undefined;
        let reached = false;
        for (let attempt = 0; attempt < 3 && mine(); attempt++) {
          const own = this.pose.read(this.now());
          if (!own.ok) break;
          if (
            aimed !== undefined &&
            Math.abs(wrapPi(own.pose.heading - aimed)) < PANORAMA_SWING
          ) {
            reached = true;
            break;
          }
          aimed = own.pose.heading;
          const relative = deg(wrapPi((bearing * Math.PI) / 180 - aimed));
          const view = viewAt(config.mounting, limits, relative, 0);
          if (!view.reachable) break;
          await driver.moveAbsolute({
            pan: view.pan,
            tilt: view.tilt,
            zoom: view.zoom,
          });
          reached = attempt === 2;
        }
        if (!reached || !mine()) continue;
        await this.albumShot(
          id,
          `panorama ${String(bearing).padStart(3, "0")}`,
        );
      }
    } catch (e) {
      this.deps.onProblem?.(
        id,
        `panorama: ${e instanceof Error ? e.message : "failed"}`,
      );
    } finally {
      if (mine()) {
        this.automatic.delete(id);
        await tracker.home().catch(() => undefined);
        this.deps.publish(this.view(tracker.snapshot()));
      }
    }
  }

  private readonly albums = new Map<
    string,
    { intervalAt?: number; vessel?: { since: number } }
  >();
  /** When each vessel was last photographed, by camera and vessel. */
  private readonly photographed = new Map<string, number>();

  private underWay(): boolean {
    const sog = numberLeaf(
      this.deps.data.getSelfPath("navigation.speedOverGround"),
    );
    return (
      sog !== undefined &&
      sog.value > this.deps.settings.albumUnderWayKnots * KNOT
    );
  }

  private isNight(): boolean {
    const mode = readLeaf(this.deps.data.getSelfPath("environment.mode"));
    return mode?.value === "night";
  }

  private async albumShot(id: string, reason: string): Promise<void> {
    try {
      await this.takePicture(id, reason);
    } catch (e) {
      this.deps.onProblem?.(
        id,
        `picture: ${e instanceof Error ? e.message : "failed"}`,
      );
    }
  }

  /** The passage album (docs/plans/m21-passage-album.md). */
  private async albumStep(now: number): Promise<void> {
    if (!this.pictures) return;
    const s = this.deps.settings;
    for (const [id, { config, tracker }] of this.entries) {
      if (!config.album) continue;
      let album = this.albums.get(id);
      if (!album) {
        album = {};
        this.albums.set(id, album);
      }
      // A vessel being photographed: wait for the camera, take it, go home.
      if (album.vessel) {
        const snapshot = tracker.snapshot();
        if (this.automatic.get(id) !== "album") {
          delete album.vessel; // the user or a collision alert took the camera
        } else if (
          snapshot.state === "tracking" ||
          now - album.vessel.since >= ALBUM_ARRIVE_MS
        ) {
          if (snapshot.state === "tracking") {
            await this.albumShot(id, "passage vessel");
          }
          delete album.vessel;
          await this.release(id);
        }
        continue;
      }
      if (this.isNight()) continue;
      if (
        s.albumIntervalMinutes > 0 &&
        this.underWay() &&
        (album.intervalAt === undefined ||
          now - album.intervalAt >= s.albumIntervalMinutes * 60_000)
      ) {
        album.intervalAt = now;
        const taken = this.albumShot(id, "passage interval");
        this.shooting = Promise.all([this.shooting, taken]);
      }
      if (s.albumVesselMetres > 0) await this.albumVessel(id, album, now);
    }
  }

  private async albumVessel(
    id: string,
    album: { vessel?: { since: number } },
    now: number,
  ): Promise<void> {
    const { config, tracker } = this.entry(id);
    const { settings } = this.deps;
    const fresh = (c: Candidate) => {
      const at = this.photographed.get(`${id}:${c.kind}:${c.id}`);
      return (
        at === undefined || now - at >= settings.albumVesselHours * 3_600_000
      );
    };
    for (const [key, at] of this.photographed) {
      if (now - at >= settings.albumVesselHours * 3_600_000) {
        this.photographed.delete(key);
      }
    }
    const near = this.targets
      .listCandidates(now)
      .filter(
        (c) =>
          (c.kind === "ais" || c.kind === "fused") &&
          c.range <= settings.albumVesselMetres &&
          fresh(c),
      )
      .sort((a, b) => a.range - b.range);
    const snapshot = tracker.snapshot();
    // A camera following the closest vessel is already looking at one.
    if (this.automatic.get(id) === "closest" && snapshot.state === "tracking") {
      const looked = near.find((c) => c.id === snapshot.target?.id);
      if (looked) {
        this.photographed.set(`${id}:${looked.kind}:${looked.id}`, now);
        await this.albumShot(id, "passage vessel");
      }
      return;
    }
    const idle =
      snapshot.state === "idle" &&
      !this.automatic.has(id) &&
      !this.following(id) &&
      !this.lookingOut(id) &&
      this.alerts.target(id) === undefined &&
      !this.mobHeld(id);
    const next = near[0];
    if (!idle || !next || !config.album) return;
    this.photographed.set(`${id}:${next.kind}:${next.id}`, now);
    album.vessel = { since: now };
    await this.follow(id, { kind: next.kind, id: next.id }, "album");
  }

  private readonly mobClaims = new Map<string, MobClaim>();
  /** Where an alarm without a position was first seen, by alarm. */
  private readonly mobPositions = new Map<string, LatLon>();
  /** Alarms said aloud, by camera and alarm. */
  private readonly mobSpoken = new Set<string>();

  private mobHeld(id: string): boolean {
    const claim = this.mobClaims.get(id);
    return claim !== undefined && !claim.paused;
  }

  private async followMob(id: string, claim: MobClaim): Promise<void> {
    await this.follow(
      id,
      {
        kind: "position",
        lat: claim.position.lat,
        lon: claim.position.lon,
        name: "Man overboard",
      },
      "mob",
      MOB_ZOOM,
    );
  }

  /** Man-overboard alarms: the cameras that opted in aim at the newest. */
  private async mobStep(now: number): Promise<void> {
    const alarm = newestMob(readMobs(this.deps.data));
    for (const [id, { config, driver }] of this.entries) {
      if (!config.trackMob) continue;
      const claim = this.mobClaims.get(id);
      if (!alarm) {
        if (claim) await this.mobClear(id, claim);
        continue;
      }
      let position = alarm.position ?? this.mobPositions.get(alarm.key);
      if (!position) {
        const own = this.pose.read(now);
        if (!own.ok) continue;
        position = own.pose.position;
      }
      this.mobPositions.set(alarm.key, position);
      if (claim?.key === alarm.key) {
        if (!claim.paused && this.automatic.get(id) !== "mob") {
          await this.followMob(id, claim);
        }
        continue;
      }
      const fresh: MobClaim = {
        key: alarm.key,
        position,
        previous: claim ? claim.previous : this.remembered.get(id),
        paused: false,
        light: (await driver.hasLight?.().catch(() => false)) === true,
        lit: claim?.lit === true,
      };
      this.mobClaims.set(id, fresh);
      await this.followMob(id, fresh);
      await this.announceMob(id, fresh, now);
    }
  }

  private async mobClear(id: string, claim: MobClaim): Promise<void> {
    await this.lightOff(id);
    this.mobClaims.delete(id);
    this.mobPositions.clear();
    for (const key of [...this.mobSpoken]) {
      if (key.startsWith(`${id}:`)) this.mobSpoken.delete(key);
    }
    // With the user at the controls the camera stays theirs.
    if (!claim.paused) {
      if (this.alerts.target(id) !== undefined) {
        // A collision alert was waiting for the camera: it takes it again.
        this.automatic.delete(id);
        this.alerts.refollow(id);
      } else {
        await this.release(id, claim.previous);
      }
    }
    this.deps.publish(this.view(this.entry(id).tracker.snapshot()));
  }

  /** Back to the man-overboard position after a command of the user. */
  async resumeMob(id: string): Promise<void> {
    const claim = this.mobClaims.get(id);
    if (!claim) throw new UnavailableError("no man-overboard alarm");
    claim.paused = false;
    await this.followMob(id, claim);
  }

  /** The white light, during a man-overboard alarm only. */
  async setLight(id: string, on: boolean): Promise<void> {
    const { driver, tracker } = this.entry(id);
    const claim = this.mobClaims.get(id);
    if (!claim) throw new UnavailableError("no man-overboard alarm");
    if (!claim.light || !driver.light) {
      throw new UnavailableError("the camera has no light");
    }
    await driver.light(on);
    claim.lit = on;
    this.deps.publish(this.view(tracker.snapshot()));
  }

  /** The light never stays on after the alarm, a stop or a new target. */
  private async lightOff(id: string): Promise<void> {
    const claim = this.mobClaims.get(id);
    if (!claim?.lit) return;
    claim.lit = false;
    try {
      await this.entry(id).driver.light?.(false);
    } catch (e) {
      this.deps.onProblem?.(
        id,
        `light: ${e instanceof Error ? e.message : "did not switch off"}`,
      );
    }
  }

  /** Said once for each alarm, whatever the quiet hours. */
  private async announceMob(
    id: string,
    claim: MobClaim,
    now: number,
  ): Promise<void> {
    const { config, driver } = this.entry(id);
    const spoken = `${id}:${claim.key}`;
    if (!config.spokenWarnings || !driver.speak || this.mobSpoken.has(spoken)) {
      return;
    }
    if (!(await driver.hasSpeaker?.()) || !this.deps.fragments) return;
    this.mobSpoken.add(spoken);
    const own = this.pose.read(now);
    const ids = composeMob(
      own.ok
        ? {
            rangeMetres: distance(own.pose.position, claim.position),
            relativeBearing: wrapPi(
              initialBearing(own.pose.position, claim.position) -
                own.pose.heading,
            ),
          }
        : {},
    );
    await this.say(id, ids);
  }

  /** Choose targets by itself once; startWatching() does this on a timer. */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.mobStep(this.now());
      await this.alerts.step(this.now());
      await this.followClosest(this.now());
      await this.lookoutStep(this.now());
      await this.albumStep(this.now());
      this.panoramaStep(this.now());
      this.caption(this.now());
      this.photographAlerts(this.now());
      this.recordAlerts();
    } finally {
      this.polling = false;
    }
  }

  async takePicture(id: string, reason = "button"): Promise<string> {
    const { config, driver, tracker } = this.entry(id);
    if (!this.pictures) throw new UnavailableError("nowhere to keep pictures");
    return this.pictures.take({
      config,
      driver,
      session: this.view(tracker.snapshot()),
      reason,
      height: config.mounting.height ?? this.pose.airHeight(),
    });
  }

  /** Resolves when pictures started by themselves are saved. */
  async settled(): Promise<void> {
    await this.shooting;
  }

  /** One picture on reaching an alerting vessel, another 30 s later. */
  private photographAlerts(now: number): void {
    for (const [id, { config, tracker }] of this.entries) {
      if (!config.pictureAlerts || !this.pictures) continue;
      const mob = this.mobHeld(id) ? this.mobClaims.get(id)?.key : undefined;
      const key = mob !== undefined ? `mob:${mob}` : this.alerts.target(id);
      if (key === undefined) {
        this.shots.delete(id);
        continue;
      }
      let shots = this.shots.get(id);
      if (shots?.key !== key) {
        shots = { key, count: 0, at: now };
        this.shots.set(id, shots);
      }
      const due =
        shots.count === 0 ||
        (shots.count === 1 && now - shots.at >= SECOND_PICTURE_MS);
      if (!due || tracker.snapshot().state !== "tracking") continue;
      if (shots.count === 0) shots.at = now;
      shots.count++;
      const taken = this.takePicture(
        id,
        mob !== undefined ? "man overboard" : "collision alert",
      ).catch((e: unknown) => {
        this.deps.onProblem?.(
          id,
          `picture: ${e instanceof Error ? e.message : "failed"}`,
        );
      });
      this.shooting = Promise.all([this.shooting, taken]);
    }
  }

  /** Video for as long as a camera responds to a collision alert. */
  private recordAlerts(): void {
    if (!this.video) return;
    for (const [id, { config, driver }] of this.entries) {
      if (!config.alertVideo) continue;
      const key = this.alerts.target(id);
      this.video.step(id, key !== undefined, driver.streamUrl?.(), () =>
        this.recordingMeta(id, key),
      );
    }
  }

  private recordingMeta(id: string, key: string | undefined): RecordingMeta {
    const { config } = this.entry(id);
    const alert = readAlerts(
      this.deps.data,
      this.deps.settings.alertLevel,
    ).find((a) => a.key === key);
    const pose = this.pose.read(this.now());
    const position = pose.ok ? pose.pose.position : undefined;
    return {
      camera: { id, name: config.name },
      ...(alert && {
        level: alert.level,
        target: `${alert.target.kind === "fused" ? "targets" : "vessels"}.${alert.target.id}`,
        ...(alert.cpa !== undefined && { cpa: alert.cpa }),
        ...(alert.tcpa !== undefined && { tcpa: alert.tcpa }),
      }),
      ...(position && { position }),
    };
  }

  /** Bring the picture captions up to date; never waits for a camera. */
  private caption(now: number): void {
    const raised = readAlerts(this.deps.data, this.deps.settings.alertLevel);
    for (const [id, { config, tracker }] of this.entries) {
      if (!config.caption) continue;
      const key = this.alerts.target(id);
      this.captions.show(
        id,
        composeCaption(
          this.view(tracker.snapshot()),
          raised.find((a) => a.key === key),
        ),
        now,
      );
    }
  }

  async startWatching(): Promise<void> {
    this.captions.reset();
    await this.pictures?.prune().catch(() => undefined);
    await this.video?.reset().catch(() => undefined);
    await this.alerts.reset();
    // Runs even with nothing switched on: the webapp can switch it on.
    if (this.deps.autoRun === false) return;
    if (!this.entries.size) return; // no cameras, or disposed meanwhile
    this.alertTimer = setInterval(() => {
      this.poll().catch(() => undefined);
    }, ALERT_POLL_MS);
  }

  private entry(id: string): Entry {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`no camera "${id}"`);
    return entry;
  }

  private persist(): void {
    if (!this.deps.settings.resumeTracking) return;
    this.deps.store?.save(
      Object.fromEntries(
        [...this.remembered].map(([id, r]) => [
          id,
          {
            target:
              r.ref.kind === "position"
                ? {
                    kind: r.ref.kind,
                    position: { latitude: r.ref.lat, longitude: r.ref.lon },
                    name: r.ref.name,
                  }
                : r.ref,
            zoom: r.zoom,
          },
        ]),
      ),
    );
  }

  private forget(id: string): void {
    if (this.remembered.delete(id)) this.persist();
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  cameras(): CameraSummary[] {
    return [...this.entries.values()].map(({ config, tracker, driver }) => ({
      id: config.id,
      name: config.name,
      backend: config.backend,
      hasPassword: config.password !== "",
      ...(config.homePreset && { homePreset: config.homePreset }),
      canRecalibrate: driver.restartPtz !== undefined,
      mounting: config.mounting,
      session: this.view(tracker.snapshot()),
    }));
  }

  session(id: string): TrackerSnapshot | undefined {
    const snapshot = this.entries.get(id)?.tracker.snapshot();
    return snapshot && this.view(snapshot);
  }

  candidates(): Candidate[] {
    return this.targets.listCandidates(this.now());
  }

  async track(id: string, ref: TargetRef, zoom?: number): Promise<void> {
    const entry = this.entry(id);
    this.userTookOver(id);
    if (zoom === undefined) delete entry.fixedZoom;
    else entry.fixedZoom = zoom;
    await this.begin(id, ref, zoom);
  }

  /**
   * The same target on every camera. A camera that cannot turn to it waits and
   * picks it up when it can; one that fails does not hold up the others.
   */
  async trackAll(ref: TargetRef, zoom?: number): Promise<TrackAllResult[]> {
    const results: TrackAllResult[] = [];
    for (const id of this.entries.keys()) {
      try {
        await this.track(id, ref, zoom);
        await this.tick(id);
        const snapshot = this.entry(id).tracker.snapshot();
        if (snapshot.state === "out-of-range") {
          const reason = snapshot.aim?.reason;
          results.push({
            id,
            outcome: "waiting",
            message: `cannot turn to it now${reason ? ` (${reason.replace(/-/g, " ")})` : ""}`,
          });
        } else if (["acquiring", "tracking"].includes(snapshot.state)) {
          results.push({ id, outcome: "tracking" });
        } else {
          results.push({
            id,
            outcome: "failed",
            message: snapshot.error ?? snapshot.state,
          });
        }
      } catch (e) {
        results.push({
          id,
          outcome: "failed",
          message: e instanceof Error ? e.message : "failed",
        });
      }
    }
    return results;
  }

  private userTookOver(id: string): void {
    this.alerts.userTookOver(id);
    const claim = this.mobClaims.get(id);
    if (claim) {
      claim.paused = true;
      if (this.automatic.get(id) === "mob") this.automatic.delete(id);
    }
    // The user's command ends a panorama round at its next step.
    if (this.automatic.get(id) === "panorama") this.automatic.delete(id);
    const config = this.entries.get(id)?.config;
    if (config?.followClosest || config?.lookout) this.paused.add(id);
  }

  private async begin(
    id: string,
    ref: TargetRef,
    zoom?: number,
  ): Promise<void> {
    this.endJog(this.entry(id));
    this.automatic.delete(id);
    // Only when it is on: a start publishes without yielding first.
    if (this.mobClaims.get(id)?.lit) await this.lightOff(id);
    const started = this.entry(id).tracker.start(ref, zoom);
    this.remembered.set(id, { ref, ...(zoom !== undefined && { zoom }) });
    this.persist();
    await started;
  }

  /** Run one control step now (the trackers also run on their own timers). */
  async tick(id: string): Promise<void> {
    await this.entry(id).tracker.tick();
  }

  async stop(id: string): Promise<void> {
    const entry = this.entry(id);
    this.userTookOver(id);
    this.automatic.delete(id);
    this.endJog(entry);
    this.forget(id);
    await this.lightOff(id);
    await entry.tracker.stop();
  }

  private endJog(entry: Entry): void {
    if (entry.jogTimer) clearTimeout(entry.jogTimer);
    delete entry.jogTimer;
  }

  /**
   * Move by hand; each axis -1..1. Ends tracking. The camera stops on its own
   * unless the call is repeated, so a lost connection cannot leave it turning.
   */
  async jog(
    id: string,
    velocity: { pan: number; tilt: number },
  ): Promise<void> {
    const entry = this.entry(id);
    this.ready(entry);
    this.userTookOver(id);
    if (entry.tracker.snapshot().state !== "idle") await this.stop(id);
    this.endJog(entry);
    if (velocity.pan === 0 && velocity.tilt === 0) {
      await entry.driver.stop();
      return;
    }
    entry.jogTimer = setTimeout(() => {
      delete entry.jogTimer;
      entry.driver.stop().catch(() => undefined);
    }, JOG_TIMEOUT_MS);
    await entry.driver.moveVelocity(velocity);
  }

  private ready(entry: Entry): void {
    if (entry.recalibrating) {
      throw new UnavailableError("the camera is recalibrating");
    }
  }

  private async directions(entry: Entry): Promise<BuiltInView[]> {
    const { limits } = await entry.driver.caps();
    return builtInViews(
      entry.config.mounting,
      limits,
      entry.config.viewDownAngle ?? VIEW_DOWN_ANGLE,
    );
  }

  /** The vessels and waypoints inside the camera's picture, left to right. */
  async inView(id: string): Promise<InView> {
    const entry = this.entry(id);
    const [{ limits }, pose] = await Promise.all([
      entry.driver.caps(),
      entry.driver.pose(),
    ]);
    const now = this.now();
    const own = this.pose.read(now);
    if (!own.ok) throw new UnavailableError(`own ship: ${own.reason}`);
    const height = entry.config.mounting.height ?? this.pose.airHeight();
    if (height === undefined)
      throw new UnavailableError("camera height unknown");
    const view = cameraView({
      own: own.pose,
      mounting: entry.config.mounting,
      pose,
      limits,
    });
    const from = own.pose.position;
    const vessels = this.targets.listCandidates(now).map((c) => ({
      kind: c.kind,
      id: c.id,
      label: c.label,
      range: c.range,
      bearing: c.bearing,
      ...(c.speed !== undefined && { speed: c.speed }),
    }));
    const waypoints = (await listWaypoints(this.deps.waypoints)).map((w) => ({
      kind: "position" as const,
      id: `waypoint:${w.id}`,
      label: w.name,
      range: distance(from, w.position),
      bearing: initialBearing(from, w.position),
      position: w.position,
    }));
    return {
      centre: {
        bearing: (view.bearing * Math.PI) / 180,
        depression: (view.depression * Math.PI) / 180,
      },
      hfov: view.hfov,
      vfov: view.vfov,
      items: inView(view, [...vessels, ...waypoints], height).map(
        ({ item, x }) => ({ ...item, x }),
      ),
    };
  }

  /** The four directions, and the views saved for this camera. */
  async views(id: string): Promise<ViewList> {
    const entry = this.entry(id);
    return {
      builtIn: (await this.directions(entry)).map((v) => ({
        id: v.id,
        name: v.name,
        reachable: v.reachable,
      })),
      saved: this.viewStore.list(id).map((v) => ({ name: v.name })),
    };
  }

  /** Point the camera at a view. Ends tracking, like a manual move. */
  async goToView(id: string, name: string): Promise<void> {
    const entry = this.entry(id);
    this.ready(entry);
    const direction = (await this.directions(entry)).find(
      (v) => v.id === name.toLowerCase(),
    );
    const view = direction ?? this.viewStore.get(id, name);
    if (!view) throw new NotFoundError("no such view");
    if (direction && !direction.reachable) {
      throw new UnavailableError(
        `${direction.name} is outside the camera's turning range`,
      );
    }
    this.userTookOver(id);
    if (entry.tracker.snapshot().state !== "idle") await this.stop(id);
    this.endJog(entry);
    await entry.driver.moveAbsolute({
      pan: view.pan,
      tilt: view.tilt,
      zoom: view.zoom,
    });
    this.deps.publish(this.view(entry.tracker.snapshot()));
  }

  /** Keep where the camera points now under a name. */
  async saveView(id: string, name: string): Promise<void> {
    const { driver } = this.entry(id);
    const { pan, tilt, zoom } = await driver.pose();
    this.viewStore.save(id, name, { pan, tilt, zoom });
  }

  removeView(id: string, name: string): boolean {
    this.entry(id);
    return this.viewStore.remove(id, name);
  }

  async zoomInfo(id: string): Promise<ZoomInfo> {
    const { driver } = this.entry(id);
    const [{ limits }, pose] = await Promise.all([
      driver.caps(),
      driver.pose(),
    ]);
    return { zoom: pose.zoom, min: limits.zoomMin, max: limits.zoomMax };
  }

  /**
   * Zoom by hand (a fraction of the camera's range), or back to automatic with
   * undefined. Tracking carries on; an idle camera zooms where it points.
   */
  async setZoom(id: string, fraction: number | undefined): Promise<void> {
    const entry = this.entry(id);
    this.ready(entry);
    if (fraction === undefined) delete entry.fixedZoom;
    else entry.fixedZoom = fraction;
    const remembered = this.remembered.get(id);
    if (remembered) {
      if (fraction === undefined) delete remembered.zoom;
      else remembered.zoom = fraction;
      this.persist();
    }
    const { tracker, driver } = entry;
    if (tracker.snapshot().state !== "idle") {
      tracker.setZoom(fraction);
    } else if (fraction !== undefined) {
      const [{ limits }, pose] = await Promise.all([
        driver.caps(),
        driver.pose(),
      ]);
      await driver.moveAbsolute({
        pan: Math.min(limits.panMax, Math.max(limits.panMin, pose.pan)),
        tilt: Math.min(limits.tiltMax, Math.max(limits.tiltMin, pose.tilt)),
        zoom: limits.zoomMin + fraction * (limits.zoomMax - limits.zoomMin),
      });
    }
    this.deps.publish(this.view(tracker.snapshot()));
  }

  /**
   * Restart the camera's PTZ drive. What is being tracked stays; the tracker
   * waits and takes up again when the camera is done.
   */
  async recalibrate(id: string): Promise<void> {
    const entry = this.entry(id);
    const { driver, tracker } = entry;
    if (!driver.restartPtz) {
      throw new UnavailableError("this camera cannot recalibrate");
    }
    this.ready(entry);
    this.endJog(entry);
    entry.recalibrating = true;
    this.deps.publish(this.view(tracker.snapshot()));
    const done = driver.restartPtz().finally(() => {
      delete entry.recalibrating;
      tracker.resend();
      this.deps.publish(this.view(tracker.snapshot()));
    });
    done.catch((e: unknown) => {
      this.deps.onProblem?.(id, `recalibration failed: ${String(e)}`);
    });
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      done,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, RESTART_REPORT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
  }

  /** Pan zero from where the camera points now, which must be at the mark. */
  async calibrate(
    id: string,
    mark: { latitude: number; longitude: number },
    apply = false,
  ): Promise<Calibration> {
    const { driver, config } = this.entry(id);
    const own = this.pose.read(this.now());
    if (!own.ok) {
      throw new UnavailableError(`own ship data unavailable (${own.reason})`);
    }
    const height = config.mounting.height ?? this.pose.airHeight();
    if (height === undefined) {
      throw new UnavailableError("camera height unknown");
    }
    const { limits } = await driver.caps();
    const observed = await driver.pose();
    if (observed.moving) {
      throw new UnavailableError("the camera is still moving");
    }
    const solution = solvePanZero(
      {
        own: own.pose,
        target: { position: { lat: mark.latitude, lon: mark.longitude } },
        mounting: config.mounting,
        cameraHeight: height,
        limits,
        settings: this.deps.settings,
      },
      observed,
    );
    if (apply) {
      config.mounting.panZero = Number(solution.panZero.toFixed(2));
      this.deps.saveMounting?.(config);
    }
    return { ...solution, applied: apply };
  }

  /** Stop tracking and go to the home preset; rejects if the camera fails. */
  async home(id: string): Promise<void> {
    const { driver, config } = this.entry(id);
    this.ready(this.entry(id));
    await this.stop(id);
    if (config.homePreset) await driver.gotoPreset(config.homePreset);
  }

  snapshot(id: string): Promise<{ contentType: string; data: Buffer }> {
    return this.entry(id).driver.snapshot();
  }

  async resume(): Promise<void> {
    if (!this.deps.settings.resumeTracking) return;
    const saved = this.deps.store?.load();
    if (!isRecord(saved)) return;
    for (const [id, value] of Object.entries(saved)) {
      if (!this.entries.has(id) || !isRecord(value)) continue;
      const request = parseTrackRequest({
        target: value.target,
        zoom: value.zoom,
      });
      if (!request.ok) continue;
      this.paused.add(id);
      await this.begin(id, request.ref, request.zoom);
    }
  }

  /** Plugin shutdown: stop every camera, keeping what was tracked for resume. */
  dispose(): void {
    clearInterval(this.alertTimer);
    this.alerts.dispose();
    void this.video?.stopAll();
    for (const id of this.mobClaims.keys()) void this.lightOff(id);
    this.captions.dispose();
    this.automatic.clear();
    for (const entry of this.entries.values()) {
      const { tracker, driver } = entry;
      this.endJog(entry);
      tracker.dispose();
      this.deps.publish(tracker.snapshot());
      driver.close();
    }
    this.entries.clear();
  }
}
