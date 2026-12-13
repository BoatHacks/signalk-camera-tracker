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

/**
 * How ONVIF's generic -1..1 position space maps to degrees, which cameras do
 * not report: the angle at each end of the range. Swapping them reverses an axis.
 */
export interface OnvifMapping {
  panAtMin?: number;
  panAtMax?: number;
  tiltAtMin?: number;
  tiltAtMax?: number;
  /** Magnification that ONVIF zoom 0 stands for (default 1; some cameras count from 0). */
  zoomAtZero?: number;
  /** Optical magnification at full zoom; absent = leave the zoom alone. */
  zoomMax?: number;
}

/** One measurement of what the camera's zoom reading really means. */
export interface ZoomPoint {
  /** Magnification the camera reports. */
  reported: number;
  /** Magnification measured in the picture, relative to the widest setting. */
  actual: number;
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
  onvif?: OnvifMapping;
  mounting: Mounting;
  /** Preset token to return to when tracking is released. */
  homePreset?: string;
  /** Horizontal field of view at the widest zoom, degrees (cameras do not report it). Default 60. */
  hfovWide?: number;
  /** Always follow the closest vessel. */
  followClosest?: boolean;
  /** Visit the nearby vessels in turn; not together with followClosest. */
  lookout?: boolean;
  /** Track the vessel that raises a collision alert. */
  trackAlerts?: boolean;
  /** Sound the siren when starting on a collision alert. */
  siren?: boolean;
  /** Save pictures of a collision alert. */
  pictureAlerts?: boolean;
  /** Record video of a collision alert. */
  alertVideo?: boolean;
  /** Degrees below horizontal for the view buttons (default 20). */
  viewDownAngle?: number;
  /** The loudhailer: recorded phrases through the camera's speaker. */
  loudhailer?: boolean;
  /** Panorama mode: at anchor, photograph the true bearings every so often. */
  panorama?: boolean;
  /** At night: "off" takes no pictures, "camera" lets the camera's own night mode do it. */
  panoramaNight?: "off" | "camera";
  /** Aim at a man-overboard alarm, over everything else. */
  trackMob?: boolean;
  /** The passage album: pictures every so often and of vessels passing close. */
  album?: boolean;
  /** Say collision alerts aloud through the speaker. */
  spokenWarnings?: boolean;
  /** Camera volume for the loudhailer, 1 to 100. */
  speakerVolume?: number;
  /** Write what the camera is looking at onto its picture. */
  caption?: boolean;
  /** Corrects the camera's zoom reading; rising in both values. */
  zoomCalibration?: ZoomPoint[];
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
  /** Targets farther away than this are not offered for picking. */
  targetListRangeMetres: number;
  /** The lookout round leaves out vessels farther away than this, metres. */
  lookoutRangeMetres: number;
  /** Seconds on each vessel, counted from arrival. */
  lookoutDwellSeconds: number;
  /** Vessels per round at most. */
  lookoutMaxVessels: number;
  /** No spoken warnings from this hour (local time, 0 to 23)... */
  speechQuietFromHour: number;
  /** ...until this one; equal hours mean no quiet hours. */
  speechQuietToHour: number;
  /** Minutes between the album's pictures under way; 0 = none. */
  albumIntervalMinutes: number;
  /** The album takes a picture of each vessel closer than this, metres; 0 = none. */
  albumVesselMetres: number;
  /** ...but each vessel once in this many hours. */
  albumVesselHours: number;
  /** Under way means faster than this, knots. */
  albumUnderWayKnots: number;
  /** Minutes between panorama rounds. */
  panoramaIntervalMinutes: number;
  /** Degrees between the directions of a round. */
  panoramaStepDegrees: number;
  resumeTracking: boolean;
  /** Lowest collision-alert level that cameras respond to. */
  alertLevel: "alert" | "warn" | "alarm";
  sirenSeconds: number;
  pictureMaxGigabytes: number;
  pictureMaxDays: number;
  videoMaxGigabytes: number;
}

export type SessionState =
  "idle" | "acquiring" | "tracking" | "out-of-range" | "lost" | "error";

/** What a camera can do, in its own native frame (degrees, optical magnification). */
export interface CameraLimits {
  panMin: number;
  panMax: number;
  tiltMin: number;
  tiltMax: number;
  zoomMin: number;
  zoomMax: number;
  /** Horizontal field of view at zoomMin, in degrees. */
  hfovWide: number;
}

export type UnreachableReason = "pan-dead-zone" | "tilt-limit";

export interface AimInfo {
  /** Camera-to-target distance, metres. */
  range: number;
  /** True bearing from the camera to the target, radians. */
  bearingTrue: number;
  /** Bearing relative to the bow, radians, positive to starboard. */
  relativeBearing: number;
  /** Depression below horizontal in the level frame, radians (negative = above). */
  depression: number;
}

/** The pose to command a camera to, in the camera's native frame. */
export interface Aim {
  /** Degrees, within the camera's pan range (clamped when unreachable). */
  pan: number;
  /** Degrees, within the camera's tilt range (clamped when unreachable). */
  tilt: number;
  /** Optical magnification, within the camera's zoom range. */
  zoom: number;
  reachable: boolean;
  reason?: UnreachableReason;
  info: AimInfo;
}
