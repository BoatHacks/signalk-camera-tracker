// Shared types (ARCHITECTURE.md §3). Types only, no behaviour.
// Camera-facing angles are degrees in the camera's native frame; everything
// else uses Signal K's SI units (metres, radians, seconds).

export type CameraBackend = "onvif" | "dahua";

export interface Mounting {
  /** Camera height above the waterline in metres; absent = use design.airHeight. */
  height?: number;
  /** Camera position relative to the GPS antenna, metres (+x toward the bow, +y to starboard). */
  offsetX: number;
  offsetY: number;
  /** Camera pan angle (degrees) that points at the bow. */
  panZero: number;
  /** +1 if increasing camera pan turns clockwise seen from above, -1 otherwise. */
  panSign: 1 | -1;
  orientation: "upright" | "inverted";
}

export interface CameraConfig {
  id: string;
  name: string;
  backend: CameraBackend;
  address: string;
  user: string;
  password: string;
  /** ONVIF media profile token. */
  profile?: string;
  mounting: Mounting;
  /** Preset token to return to when tracking is released. */
  homePreset?: string;
}

export interface PluginSettings {
  cameras: CameraConfig[];
  tickRateHz: number;
  aisStaleSeconds: number;
  fusedStaleSeconds: number;
  lostToHomeSeconds: number;
  /** Tracking dead-band as a fraction of the current horizontal field of view. */
  deadBandFovFraction: number;
  deadBandMinDegrees: number;
  defaultTargetSizeMetres: number;
  /** Fraction of the frame width the target should fill when zooming. */
  zoomFillFraction: number;
  /** Fraction of the camera's maximum speed used for slews. */
  maxSlewSpeedFraction: number;
  headingStaleSeconds: number;
  attitudeStaleSeconds: number;
  resumeTracking: boolean;
}

export type SessionState =
  "idle" | "acquiring" | "tracking" | "out-of-range" | "lost" | "error";
