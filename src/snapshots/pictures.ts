import type { CameraDriver } from "../camera/driver.js";
import { hfovAtZoom } from "../geometry/aim.js";
import { wrap360 } from "../geometry/angles.js";
import { distance, initialBearing } from "../geometry/earth.js";
import {
  numberLeaf,
  positionLeaf,
  plainString,
  isRecord,
  type DataApi,
} from "../signalk.js";
import type { TrackerSnapshot } from "../tracker/tracker.js";
import type { CameraConfig } from "../types.js";
import { commentFor, targetDetails, values } from "./details.js";
import { readComment, writeExif } from "./exif.js";
import type { PictureStore, StoredPicture } from "./store.js";

// Takes a picture with a camera, tags it and files it (docs/plans/m20-event-snapshots.md).

export interface Shot {
  config: CameraConfig;
  driver: CameraDriver;
  session: TrackerSnapshot;
  reason: string;
  /** Camera height above the water, metres. */
  height: number | undefined;
}

export interface Picture extends StoredPicture {
  takenAt?: string;
  reason?: string;
  camera?: string;
  target?: string;
}

const degrees = (radians: number) => wrap360((radians * 180) / Math.PI);

/** `(-)hhmm`, as `environment.time.timezoneOffset` has it, in minutes. */
const minutes = (hhmm: number) =>
  Math.sign(hhmm) *
  (Math.floor(Math.abs(hhmm) / 100) * 60 + (Math.abs(hhmm) % 100));

export class Pictures {
  constructor(
    private readonly store: PictureStore,
    private readonly data: DataApi,
    private readonly software: string,
    private readonly now: () => number,
  ) {}

  async take(shot: Shot): Promise<string> {
    const { config, driver, session } = shot;
    const [image, pose, info, caps] = await Promise.all([
      driver.snapshot(),
      driver.pose().catch(() => undefined),
      driver.info?.().catch(() => undefined),
      driver.caps().catch(() => undefined),
    ]);
    const takenAt = new Date(this.now());
    const self = (path: string) => this.data.getSelfPath(path);
    const position = positionLeaf(self("navigation.position"))?.position;
    const heading = numberLeaf(self("navigation.headingTrue"))?.value;
    const course = numberLeaf(self("navigation.courseOverGroundTrue"))?.value;
    const offset = numberLeaf(self("environment.time.timezoneOffset"))?.value;
    const { panZero, panSign } = config.mounting;
    const direction =
      pose && heading !== undefined
        ? wrap360(degrees(heading) + panSign * (pose.pan - panZero))
        : undefined;
    const target = session.state === "idle" ? undefined : session.target;
    const range =
      target && position ? distance(position, target.position) : undefined;
    const bearing =
      target && position
        ? degrees(initialBearing(position, target.position))
        : undefined;

    const details = target && targetDetails(this.data, target);
    const mmsi = /mmsi:(\d+)$/.exec(target?.id ?? "")?.[1];
    const name = target?.label;
    // The field of view is only known where the camera is configured with it.
    const hfov =
      pose && caps && config.hfovWide !== undefined
        ? hfovAtZoom(caps.limits, pose.zoom)
        : undefined;

    const lens = info?.lens;
    // Only the two ends are known; in between is an estimate.
    let focalMm: number | undefined;
    if (lens && pose && caps) {
      const { zoomMin, zoomMax } = caps.limits;
      const along =
        zoomMax > zoomMin
          ? Math.min(
              1,
              Math.max(0, (pose.zoom - zoomMin) / (zoomMax - zoomMin)),
            )
          : 0;
      focalMm = lens.wideMm + along * (lens.teleMm - lens.wideMm);
    }

    const comment = commentFor({
      reason: shot.reason,
      takenAt: takenAt.toISOString(),
      camera: {
        id: config.id,
        name: config.name,
        ...(pose && { pan: pose.pan, tilt: pose.tilt, zoom: pose.zoom }),
        ...(direction !== undefined && { bearingTrue: direction }),
      },
      ...(range !== undefined && { range, bearingTrue: bearing }),
      navigation: values(self("navigation")),
      ...(details && { target: details }),
    });

    const tagged = writeExif(image.data, {
      takenAt,
      offsetMinutes: offset === undefined ? 0 : minutes(offset),
      software: this.software,
      comment,
      description: name
        ? [name, mmsi && mmsi !== name ? `MMSI ${mmsi}` : undefined]
            .filter(Boolean)
            .join(", ")
        : undefined,
      make: info?.make,
      model: info?.model,
      focalMm,
      focal35:
        hfov === undefined ? undefined : 18 / Math.tan((hfov * Math.PI) / 360),
      lens: lens && {
        ...lens,
        make: info.make,
        model:
          `${info.model ?? ""} built-in ${lens.wideMm}-${lens.teleMm}mm f/${lens.wideF}-${lens.teleF}`.trim(),
      },
      position,
      altitude: shot.height,
      speed: numberLeaf(self("navigation.speedOverGround"))?.value,
      courseDeg: course === undefined ? undefined : degrees(course),
      directionDeg: direction,
      target: target && {
        lat: target.position.lat,
        lon: target.position.lon,
        bearingDeg: bearing,
        distanceM: range,
      },
    });
    return this.store.save(tagged, takenAt, config.id);
  }

  /** Stored pictures, newest first, with what their comments say. */
  async list(before?: string, limit = 12): Promise<Picture[]> {
    const page = await this.store.list({ before, limit });
    return Promise.all(page.map((p) => this.describe(p)));
  }

  private async describe(stored: StoredPicture): Promise<Picture> {
    try {
      const head = await this.store.head(stored.id);
      const d = JSON.parse((head && readComment(head)) ?? "") as unknown;
      if (!isRecord(d)) return stored;
      const camera = isRecord(d.camera) ? plainString(d.camera.id) : undefined;
      const target = isRecord(d.target)
        ? plainString(d.target.label)
        : undefined;
      return {
        ...stored,
        ...(typeof d.takenAt === "string" && { takenAt: d.takenAt }),
        ...(typeof d.reason === "string" && { reason: d.reason }),
        ...(camera && { camera }),
        ...(target && { target }),
      };
    } catch {
      return stored;
    }
  }

  file = (id: string) => this.store.file(id);
  keep = (id: string, keep: boolean) => this.store.keep(id, keep);
  remove = (id: string) => this.store.remove(id);
  prune = () => this.store.prune();
}
