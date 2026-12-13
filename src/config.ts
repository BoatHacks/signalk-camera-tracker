import type {
  CameraConfig,
  Mounting,
  OnvifMapping,
  PluginSettings,
  ZoomPoint,
} from "./types.js";

// Plugin configuration: the JSON schema shown in the Signal K admin UI, the
// defaults agreed in SPEC.md §9, and validation of what the user saved.

export const SCHEMA_DEFAULTS: PluginSettings = {
  cameras: [],
  tickRateHz: 4,
  aisStaleSeconds: 600,
  fusedStaleSeconds: 10,
  lostToHomeSeconds: 60,
  deadBandFovFraction: 0.1,
  deadBandMinDegrees: 0.3,
  defaultTargetSizeMetres: 10,
  zoomFillFraction: 0.3,
  maxSlewSpeedFraction: 0.6,
  headingStaleSeconds: 5,
  attitudeStaleSeconds: 3,
  targetListRangeMetres: 20_000,
  panoramaIntervalMinutes: 60,
  panoramaStepDegrees: 60,
  albumIntervalMinutes: 15,
  albumVesselMetres: 500,
  albumVesselHours: 12,
  albumUnderWayKnots: 1.5,
  speechQuietFromHour: 0,
  speechQuietToHour: 0,
  lookoutRangeMetres: 5556,
  lookoutDwellSeconds: 10,
  lookoutMaxVessels: 8,
  resumeTracking: false,
  alertLevel: "alarm",
  sirenSeconds: 3,
  pictureMaxGigabytes: 2,
  pictureMaxDays: 90,
  videoMaxGigabytes: 5,
};

const ALERT_LEVELS = ["alarm", "warn", "alert"] as const;

type NumericKey = {
  [K in keyof PluginSettings]: PluginSettings[K] extends number ? K : never;
}[keyof PluginSettings];

/** Allowed range for each numeric setting; values outside are clamped. */
const RANGES: Record<NumericKey, { min: number; max: number; title: string }> =
  {
    tickRateHz: { min: 1, max: 10, title: "Control tick rate (Hz)" },
    aisStaleSeconds: {
      min: 30,
      max: 3600,
      title: "AIS target stale after (s)",
    },
    fusedStaleSeconds: {
      min: 2,
      max: 300,
      title: "Radar/fused target stale after (s)",
    },
    lostToHomeSeconds: {
      min: 5,
      max: 3600,
      title: "Return to home preset after target lost (s)",
    },
    deadBandFovFraction: {
      min: 0,
      max: 0.5,
      title: "Tracking dead-band (fraction of horizontal field of view)",
    },
    deadBandMinDegrees: {
      min: 0,
      max: 5,
      title: "Minimum tracking dead-band (degrees)",
    },
    defaultTargetSizeMetres: {
      min: 1,
      max: 400,
      title: "Default target size (m), used when AIS length is unknown",
    },
    zoomFillFraction: {
      min: 0.05,
      max: 0.9,
      title: "Target size as a fraction of frame width when zooming",
    },
    maxSlewSpeedFraction: {
      min: 0.05,
      max: 1,
      title: "Maximum slew speed (fraction of camera maximum)",
    },
    headingStaleSeconds: {
      min: 1,
      max: 60,
      title: "Heading stale after (s); tracking stops",
    },
    attitudeStaleSeconds: {
      min: 1,
      max: 60,
      title: "Roll/pitch stale after (s); correction is dropped",
    },
    targetListRangeMetres: {
      min: 500,
      max: 200_000,
      title: "List targets within this range (m)",
    },
    panoramaIntervalMinutes: {
      min: 5,
      max: 1440,
      title: "Panorama mode: minutes between rounds",
    },
    panoramaStepDegrees: {
      min: 15,
      max: 180,
      title: "Panorama mode: degrees between the directions of a round",
    },
    albumIntervalMinutes: {
      min: 0,
      max: 1440,
      title: "Passage album: minutes between pictures under way (0 = none)",
    },
    albumVesselMetres: {
      min: 0,
      max: 5000,
      title: "Passage album: picture of each vessel closer than (m, 0 = none)",
    },
    albumVesselHours: {
      min: 1,
      max: 168,
      title: "Passage album: each vessel once in (hours)",
    },
    albumUnderWayKnots: {
      min: 0,
      max: 20,
      title: "Passage album: under way means faster than (knots)",
    },
    speechQuietFromHour: {
      min: 0,
      max: 23,
      title: "No spoken warnings from this hour (0 to 23, local time)",
    },
    speechQuietToHour: {
      min: 0,
      max: 23,
      title: "...until this hour (same hour as above means no quiet hours)",
    },
    lookoutRangeMetres: {
      min: 500,
      max: 100_000,
      title: "Lookout round: vessels within this range (m)",
    },
    lookoutDwellSeconds: {
      min: 3,
      max: 300,
      title: "Lookout round: seconds on each vessel",
    },
    lookoutMaxVessels: {
      min: 1,
      max: 20,
      title: "Lookout round: vessels per round",
    },
    sirenSeconds: {
      min: 1,
      max: 10,
      title: "Siren duration on a collision alert (s)",
    },
    pictureMaxGigabytes: {
      min: 0.1,
      max: 100,
      title: "Most disk space for pictures (GB); the oldest are deleted first",
    },
    pictureMaxDays: {
      min: 1,
      max: 3650,
      title: "Delete pictures older than (days), except kept ones",
    },
    videoMaxGigabytes: {
      min: 0.1,
      max: 500,
      title: "Most disk space for video (GB); the oldest are deleted first",
    },
  };

const NUMERIC_KEYS = Object.keys(RANGES) as NumericKey[];

export interface MergeResult {
  settings: PluginSettings;
  /** Human-readable problems with the saved config; never contain passwords. */
  warnings: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseMounting(raw: unknown): Mounting {
  const m = isRecord(raw) ? raw : {};
  const mounting: Mounting = {
    offsetX: finite(m.offsetX) ? m.offsetX : 0,
    offsetY: finite(m.offsetY) ? m.offsetY : 0,
    panZero: finite(m.panZero) ? m.panZero : 0,
    panSign: m.panSign === -1 ? -1 : 1,
    orientation: m.orientation === "inverted" ? "inverted" : "upright",
  };
  if (finite(m.height) && m.height > 0) mounting.height = m.height;
  return mounting;
}

const ONVIF_FIELDS = [
  ["panAtMin", "Pan angle at ONVIF x = -1 (deg)", -360, 360],
  ["panAtMax", "Pan angle at ONVIF x = +1 (deg)", -360, 360],
  ["tiltAtMin", "Tilt angle at ONVIF y = -1 (deg)", -180, 180],
  ["tiltAtMax", "Tilt angle at ONVIF y = +1 (deg)", -180, 180],
  ["zoomAtZero", "Magnification at ONVIF zoom 0 (usually 1)", 0, 1],
  ["zoomMax", "Optical magnification at full zoom", 1, 100],
] as const;

function parseOnvif(raw: unknown): OnvifMapping | undefined {
  if (!isRecord(raw)) return undefined;
  const out: OnvifMapping = {};
  for (const [key, , min, max] of ONVIF_FIELDS) {
    const value = raw[key];
    if (finite(value) && value >= min && value <= max) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

function parseZoomCalibration(
  raw: unknown,
  label: string,
  warnings: string[],
): ZoomPoint[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const inRange = (v: unknown): v is number => finite(v) && v >= 1 && v <= 200;
  const points: ZoomPoint[] = [];
  for (const p of raw) {
    if (isRecord(p) && inRange(p.reported) && inRange(p.actual)) {
      points.push({ reported: p.reported, actual: p.actual });
    } else {
      warnings.push(
        `${label}: zoom calibration row needs two numbers from 1, ignored`,
      );
    }
  }
  points.sort((a, b) => a.reported - b.reported);
  const rising = points.every((p, i) => {
    const before = points[i - 1] ?? (p.reported > 1 ? ONE : undefined);
    return (
      !before || (p.reported > before.reported && p.actual > before.actual)
    );
  });
  if (!rising) {
    warnings.push(
      `${label}: zoom calibration must rise in both columns, not used`,
    );
    return undefined;
  }
  return points.length ? points : undefined;
}

const ONE: ZoomPoint = { reported: 1, actual: 1 };

function parseCamera(
  raw: unknown,
  index: number,
  seen: Set<string>,
  warnings: string[],
): CameraConfig | null {
  const label = `cameras[${index}]`;
  if (!isRecord(raw)) {
    warnings.push(`${label}: not an object, ignored`);
    return null;
  }
  if (raw.enabled === false) return null;
  const id = str(raw.id);
  if (!id) {
    warnings.push(`${label}: missing id, ignored`);
    return null;
  }
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) {
    warnings.push(
      `${label}: id may only use letters, digits, - and _, ignored`,
    );
    return null;
  }
  if (seen.has(id)) {
    warnings.push(`${label}: duplicate id "${id}", ignored`);
    return null;
  }
  const backend = raw.backend;
  if (backend !== "onvif" && backend !== "dahua") {
    warnings.push(
      `${label} "${id}": backend must be "onvif" or "dahua", ignored`,
    );
    return null;
  }
  const address = str(raw.address);
  if (!address) {
    warnings.push(`${label} "${id}": missing address, ignored`);
    return null;
  }
  seen.add(id);
  const camera: CameraConfig = {
    id,
    name: str(raw.name) || id,
    backend,
    address,
    user: str(raw.user),
    password: typeof raw.password === "string" ? raw.password : "",
    mounting: parseMounting(raw.mounting),
    followClosest: raw.followClosest === true && raw.lookout !== true,
    lookout: raw.lookout === true,
    album: raw.album === true,
    trackMob: raw.trackMob === true,
    panorama: raw.panorama === true,
    panoramaNight: raw.panoramaNight === "camera" ? "camera" : "off",
    loudhailer: raw.loudhailer === true,
    spokenWarnings: raw.spokenWarnings === true,
    speakerVolume: finite(raw.speakerVolume)
      ? Math.min(100, Math.max(1, Math.round(raw.speakerVolume)))
      : 30,
    trackAlerts: raw.trackAlerts === true,
    siren: raw.siren === true,
    caption: raw.caption === true,
    pictureAlerts: raw.pictureAlerts === true,
    alertVideo: raw.alertVideo === true,
  };
  const profile = str(raw.profile);
  if (profile) camera.profile = profile;
  const onvif = parseOnvif(raw.onvif);
  if (onvif) camera.onvif = onvif;
  const homePreset = str(raw.homePreset);
  if (homePreset) camera.homePreset = homePreset;
  if (finite(raw.hfovWide) && raw.hfovWide >= 10 && raw.hfovWide <= 170) {
    camera.hfovWide = raw.hfovWide;
  }
  if (finite(raw.viewDownAngle)) {
    camera.viewDownAngle = Math.min(90, Math.max(0, raw.viewDownAngle));
  }
  const zoomCalibration = parseZoomCalibration(
    raw.zoomCalibration,
    `${label} "${id}"`,
    warnings,
  );
  if (zoomCalibration) camera.zoomCalibration = zoomCalibration;
  return camera;
}

/** Fill defaults, clamp ranges and drop invalid cameras. Never throws, never mutates `raw`. */
export function mergeSettings(raw: unknown): MergeResult {
  const input = isRecord(raw) ? raw : {};
  const warnings: string[] = [];
  const settings: PluginSettings = { ...SCHEMA_DEFAULTS, cameras: [] };

  for (const key of NUMERIC_KEYS) {
    const value = input[key];
    if (value === undefined) continue;
    const { min, max } = RANGES[key];
    if (!finite(value)) {
      warnings.push(`${key}: not a number, using ${SCHEMA_DEFAULTS[key]}`);
      continue;
    }
    const clamped = Math.min(max, Math.max(min, value));
    if (clamped !== value) {
      warnings.push(
        `${key}: ${value} is outside ${min}..${max}, using ${clamped}`,
      );
    }
    settings[key] = clamped;
  }

  if (typeof input.resumeTracking === "boolean") {
    settings.resumeTracking = input.resumeTracking;
  }

  if (input.alertLevel !== undefined) {
    const level = ALERT_LEVELS.find((l) => l === input.alertLevel);
    if (level) settings.alertLevel = level;
    else
      warnings.push(
        `alertLevel: not one of ${ALERT_LEVELS.join(", ")}, using ${SCHEMA_DEFAULTS.alertLevel}`,
      );
  }

  if (Array.isArray(input.cameras)) {
    const seen = new Set<string>();
    input.cameras.forEach((cam, i) => {
      const parsed = parseCamera(cam, i, seen, warnings);
      if (parsed) settings.cameras.push(parsed);
    });
  }

  return { settings, warnings };
}

interface NumberProperty {
  type: "number";
  title: string;
  default: number;
  minimum: number;
  maximum: number;
}

/** JSON schema for the Plugin Config screen. */
export function buildSchema() {
  const numbers = {} as Record<NumericKey, NumberProperty>;
  for (const key of NUMERIC_KEYS) {
    const { min, max, title } = RANGES[key];
    numbers[key] = {
      type: "number",
      title,
      default: SCHEMA_DEFAULTS[key],
      minimum: min,
      maximum: max,
    };
  }
  return {
    type: "object" as const,
    properties: {
      cameras: {
        type: "array" as const,
        title: "Cameras",
        items: {
          type: "object" as const,
          required: ["id", "backend", "address"],
          properties: {
            id: {
              type: "string" as const,
              title: "Camera id (letters, digits, dashes)",
            },
            name: { type: "string" as const, title: "Display name" },
            enabled: {
              type: "boolean" as const,
              title: "Camera in use",
              default: true,
            },
            followClosest: {
              type: "boolean" as const,
              title: "Always follow the closest vessel",
              description:
                "Also switched in the webapp. A command of the user pauses it until it is switched on again or the plugin restarts.",
              default: false,
            },
            lookout: {
              type: "boolean" as const,
              title: "Lookout round",
              description:
                "Visit the vessels nearby in turn, nearest first or those with a collision alert first. Not together with following the closest vessel; also switched in the webapp.",
              default: false,
            },
            trackAlerts: {
              type: "boolean" as const,
              title: "Track the vessel that raises a collision alert",
              default: false,
            },
            siren: {
              type: "boolean" as const,
              title: "Sound the siren on a collision alert (very loud)",
              description:
                "Needs tracking of collision alerts. Only on camera models known to have a siren (Dahua backend). It plays the sound selected on the camera, and is very loud even at low camera volume.",
              default: false,
            },
            caption: {
              type: "boolean" as const,
              title: "Write a caption onto the picture",
              description:
                "Name and MMSI of the tracked target; motion and closest approach during a collision alert. It appears in every stream and recording. On the Dahua backend it uses the camera's second custom title, and the date and time change size with it.",
              default: false,
            },
            pictureAlerts: {
              type: "boolean" as const,
              title: "Save pictures of a collision alert",
              description:
                "Needs tracking of collision alerts. One picture when the camera reaches the vessel and one 30 s later. Pictures hold your position and navigation data.",
              default: false,
            },
            alertVideo: {
              type: "boolean" as const,
              title: "Record video of a collision alert",
              description:
                "Needs tracking of collision alerts and a camera whose stream the plugin can open (Dahua) and ffmpeg on this computer. Records from when the camera responds until 15 s after the alert ends, in files of ten minutes, with the camera's sound. The camera's caption is part of the video. Keeps at most the disk space set below.",
              default: false,
            },
            backend: {
              type: "string" as const,
              title: "Backend",
              enum: ["onvif", "dahua"],
              default: "onvif",
            },
            address: {
              type: "string" as const,
              title: "IP address or host name",
            },
            user: { type: "string" as const, title: "Camera user" },
            password: { type: "string" as const, title: "Camera password" },
            profile: {
              type: "string" as const,
              title: "ONVIF media profile token (optional)",
            },
            onvif: {
              type: "object" as const,
              title: "ONVIF position mapping (ONVIF backend only)",
              properties: Object.fromEntries(
                ONVIF_FIELDS.map(([key, title, minimum, maximum]) => [
                  key,
                  { type: "number" as const, title, minimum, maximum },
                ]),
              ),
            },
            homePreset: {
              type: "string" as const,
              title: "Home preset token (optional)",
            },
            hfovWide: {
              type: "number" as const,
              title: "Horizontal field of view at widest zoom (deg)",
              default: 60,
              minimum: 10,
              maximum: 170,
            },
            panorama: {
              type: "boolean" as const,
              title: "Panorama mode",
              description:
                "At anchor, with the camera idle: every so often photograph the same true bearings (every 60 degrees by default), to compare after a windy night. Directions the camera cannot turn to are skipped. Off by default; see the panorama settings.",
              default: false,
            },
            panoramaNight: {
              type: "string" as const,
              title: "Panorama mode at night (environment.mode is night)",
              description:
                '"off": take no pictures at night. "camera": go on and let the camera\'s own night mode and infrared do what they can; the plugin changes no camera setting.',
              enum: ["off", "camera"],
              default: "off",
            },
            trackMob: {
              type: "boolean" as const,
              title: "Aim at a man-overboard alarm",
              description:
                "When a man-overboard alarm is raised (notifications.mob), aim at its position and hold it while the boat manoeuvres, over everything else. It does not find the person: a head in the water is a few pixels at best. Needs the alarm's position, or uses the own position when it was raised. Off by default.",
              default: false,
            },
            album: {
              type: "boolean" as const,
              title: "Passage album",
              description:
                "A picture every so often while under way, and one of each vessel that comes close (the camera aims at it when idle). Never in the dark, and never interrupts you or a collision alert. Off by default; see the passage album settings.",
              default: false,
            },
            loudhailer: {
              type: "boolean" as const,
              title:
                "Loudhailer: recorded phrases through the camera's speaker",
              description:
                'Buttons in the webapp play warnings such as "Keep clear". Dahua cameras with a speaker only. Off by default.',
              default: false,
            },
            spokenWarnings: {
              type: "boolean" as const,
              title: "Say collision alerts aloud through the camera's speaker",
              description:
                'A sentence such as "collision alarm, vessel, starboard beam, five hundred metres", once for each alert and level; stops when the alert is acknowledged. Needs tracking of collision alerts and a speaker; the siren, when on, takes its place. Off by default.',
              default: false,
            },
            speakerVolume: {
              type: "number" as const,
              title: "Loudhailer: camera speaker volume (1 to 100)",
              description:
                "Set on the camera before each phrase; also the volume of its own warning sounds. The upper limit for the loudhailer.",
              default: 30,
              minimum: 1,
              maximum: 100,
            },
            viewDownAngle: {
              type: "number" as const,
              title: "Down angle of the view buttons (deg below horizontal)",
              description:
                "How far the camera looks down when you choose Ahead, Starboard, Astern or Port. Steeper shows more of the deck and less of the horizon.",
              default: 20,
              minimum: 0,
              maximum: 90,
            },
            zoomCalibration: {
              type: "array" as const,
              title: "Zoom calibration (optional)",
              description:
                "For cameras whose zoom reading is not the real magnification. At a few zoom settings, note the zoom the camera reports and measure how much larger an object is in the picture than at the widest setting. Leave empty to trust the camera.",
              items: {
                type: "object" as const,
                required: ["reported", "actual"],
                properties: {
                  reported: {
                    type: "number" as const,
                    title: "Zoom the camera reports",
                    minimum: 1,
                    maximum: 200,
                  },
                  actual: {
                    type: "number" as const,
                    title: "Measured magnification",
                    minimum: 1,
                    maximum: 200,
                  },
                },
              },
            },
            mounting: {
              type: "object" as const,
              title: "Mounting",
              properties: {
                height: {
                  type: "number" as const,
                  title: "Height above waterline (m); empty = design.airHeight",
                },
                offsetX: {
                  type: "number" as const,
                  title: "Forward of GPS antenna (m)",
                  default: 0,
                },
                offsetY: {
                  type: "number" as const,
                  title: "Starboard of GPS antenna (m)",
                  default: 0,
                },
                panZero: {
                  type: "number" as const,
                  title: "Camera pan angle that points at the bow (deg)",
                  default: 0,
                },
                panSign: {
                  type: "number" as const,
                  title:
                    "Pan direction (1 = clockwise, -1 = counter-clockwise)",
                  enum: [1, -1],
                  default: 1,
                },
                orientation: {
                  type: "string" as const,
                  title: "Orientation",
                  enum: ["upright", "inverted"],
                  default: "upright",
                },
              },
            },
          },
        },
      },
      ...numbers,
      alertLevel: {
        type: "string" as const,
        title: "Lowest collision-alert level that cameras respond to",
        description:
          "Alerts come from another plugin, such as Collision Alerts (@signalk/collision-alerts).",
        enum: [...ALERT_LEVELS],
        default: SCHEMA_DEFAULTS.alertLevel,
      },
      resumeTracking: {
        type: "boolean" as const,
        title: "Resume tracking after a restart",
        default: SCHEMA_DEFAULTS.resumeTracking,
      },
    },
  };
}
