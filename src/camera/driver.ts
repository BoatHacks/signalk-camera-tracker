import type { CameraLimits } from "../types.js";

// The interface the tracker drives cameras through (ARCHITECTURE.md §2.4).
// Angles are degrees in the camera's own native frame; zoom is optical
// magnification (1 = widest). Drivers translate to and from wire units.

/** How far the position a camera reports can be trusted as the real position. */
export type FeedbackQuality = "true" | "commanded" | "none";

export interface CameraCaps {
  limits: CameraLimits;
  feedback: FeedbackQuality;
  presets: boolean;
  /** Largest preset number, when presets are supported. */
  presetMax?: number;
  /** Measured top speeds in degrees per second, for planning slews. */
  maxPanSpeed: number;
  maxTiltSpeed: number;
  /**
   * Longest absolute move to command at once, for cameras that cannot abort one
   * in flight. Absent = no limit.
   */
  maxStepDegrees?: number;
  snapshot: boolean;
}

export interface CameraPose {
  pan: number;
  tilt: number;
  zoom: number;
  moving: boolean;
}

export type CameraErrorCode =
  "timeout" | "auth" | "http" | "network" | "protocol" | "range";

export class CameraError extends Error {
  constructor(
    readonly code: CameraErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CameraError";
  }
}

/** Text to write onto the camera's picture. */
export interface Caption {
  lines: string[];
  /** Use the small font, where the camera has a choice. */
  small: boolean;
}

/** What a driver needs to change or remove its caption; the caller stores it. */
export type CaptionMemo = Record<string, string>;

/** What a camera is, for a picture's EXIF. */
export interface Lens {
  /** Focal length at the widest and the longest zoom, millimetres. */
  wideMm: number;
  teleMm: number;
  /** Largest aperture, as an f-number, at those two ends. */
  wideF: number;
  teleF: number;
}

export interface CameraInfo {
  make?: string;
  model?: string;
  /** The built-in zoom lens, where its datasheet is known. */
  lens?: Lens;
}

export interface CameraDriver {
  caps(): Promise<CameraCaps>;
  /**
   * Move to an absolute pose; rejects with `range` outside the camera's limits.
   * May resolve only when the move has finished; `pose` and `stop` stay usable.
   */
  moveAbsolute(target: {
    pan: number;
    tilt: number;
    zoom?: number;
  }): Promise<void>;
  /** Continuous move; each axis -1..1 (positive = increasing pan / increasing tilt). Zero stops. */
  moveVelocity(velocity: { pan: number; tilt: number }): Promise<void>;
  stop(): Promise<void>;
  gotoPreset(token: string): Promise<void>;
  pose(): Promise<CameraPose>;
  snapshot(): Promise<{ contentType: string; data: Buffer }>;
  /** Whether this camera is a model known to have a siren. */
  hasSiren?(): Promise<boolean>;
  /** Start or stop the siren; it may sound until it is stopped. */
  siren?(on: boolean): Promise<void>;
  /** Whether this camera is a model known to have a white light. */
  hasLight?(): Promise<boolean>;
  /** Switch the white light on or off. */
  light?(on: boolean): Promise<void>;
  /** Whether this camera is a model known to have a speaker. */
  hasSpeaker?(): Promise<boolean>;
  /**
   * Play G.711 A-law audio (8000 samples a second) through the speaker at a
   * camera volume of 1 to 100; resolves when it has been played or stopped.
   */
  speak?(
    audio: Buffer,
    options: { volume: number; signal?: AbortSignal },
  ): Promise<void>;
  /**
   * Restart the pan, tilt and zoom drive so it finds its positions again.
   * Resolves when the camera has finished, which can take a minute.
   */
  restartPtz?(): Promise<void>;
  /**
   * Where the camera's main video stream is, with the login in it; for
   * recording. Absent where the driver cannot say.
   */
  streamUrl?(): string | undefined;
  info?(): Promise<CameraInfo>;
  /** Note what writing a caption will change. */
  captionPrepare?(): Promise<CaptionMemo>;
  /** Write a caption onto the picture, or remove it. Returns the new memo. */
  caption?(
    content: Caption | undefined,
    memo: CaptionMemo,
  ): Promise<CaptionMemo>;
  close(): void;
}
