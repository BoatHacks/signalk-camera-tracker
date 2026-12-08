import type { CameraConfig } from "../types.js";
import {
  CameraError,
  type CameraCaps,
  type CameraInfo,
  type Caption,
  type CaptionMemo,
  type CameraDriver,
  type CameraPose,
} from "./driver.js";
import {
  attribute,
  element,
  escapeXml,
  SoapClient,
  unescapeXml,
} from "./onvif-soap.js";

// Generic ONVIF PTZ. ONVIF positions are unitless (-1..1, zoom 0..1), so the
// degrees at each end come from the camera's configuration. Position feedback is
// not trusted: the reference camera's GetStatus echoes the commanded position
// during a move and its SOAP server stalls when polled while moving, so after a
// move this driver reports what it commanded.

/** Nominal top speeds used to estimate when a move is over, degrees per second. */
const PAN_SPEED = 30;
const TILT_SPEED = 20;
const SETTLE_MS = 500;

interface Services {
  media: string;
  ptz: string;
  profile: string;
}

interface Axis {
  atMin: number;
  atMax: number;
}

/** Degrees to -1..1 and back, for an axis whose ends may be given either way round. */
const toUnit = (deg: number, a: Axis) =>
  -1 + (2 * (deg - a.atMin)) / (a.atMax - a.atMin);
const toDegrees = (unit: number, a: Axis) =>
  a.atMin + ((unit + 1) / 2) * (a.atMax - a.atMin);
const axis = (atMin: number, atMax: number): Axis =>
  atMin === atMax ? { atMin: -180, atMax: 180 } : { atMin, atMax };
const fixed = (n: number) => Number(n.toFixed(6));

function pathOf(url: string | undefined, fallback: string): string {
  try {
    const u = new URL(unescapeXml(url ?? ""));
    return u.pathname + u.search;
  } catch {
    return fallback;
  }
}

export class OnvifDriver implements CameraDriver {
  private readonly soap: SoapClient;
  private readonly now: () => number;
  private readonly speed: number;
  private readonly pan: Axis;
  private readonly tilt: Axis;
  private readonly zoomMax: number;
  private readonly zoomAtZero: number;
  private services: Promise<Services> | undefined;
  /** The last absolute command, and when it should be complete. */
  private commanded:
    (Omit<CameraPose, "moving"> & { until: number }) | undefined;
  private moving = false;

  constructor(
    private readonly config: CameraConfig,
    opts: {
      timeoutMs?: number;
      /** Fraction of the camera's maximum speed for absolute moves. */
      speedFraction?: number;
      now?: () => number;
    } = {},
  ) {
    const base = /^https?:\/\//.test(config.address)
      ? config.address
      : `http://${config.address}`;
    this.now = opts.now ?? Date.now;
    this.speed = Math.min(1, Math.max(0.05, opts.speedFraction ?? 0.6));
    this.soap = new SoapClient(
      base,
      config.user,
      config.password,
      opts.timeoutMs ?? 4000,
      this.now,
    );
    const m = config.onvif ?? {};
    this.pan = axis(m.panAtMin ?? -180, m.panAtMax ?? 180);
    this.tilt = axis(m.tiltAtMin ?? -90, m.tiltAtMax ?? 90);
    this.zoomMax = Math.max(1, m.zoomMax ?? 1);
    this.zoomAtZero = Math.min(1, Math.max(0, m.zoomAtZero ?? 1));
  }

  private connect(): Promise<Services> {
    this.services ??= this.discover().catch((e: unknown) => {
      this.services = undefined;
      throw e;
    });
    return this.services;
  }

  private async discover(): Promise<Services> {
    const caps = await this.soap.call(
      "/onvif/device_service",
      "<tds:GetCapabilities><tds:Category>All</tds:Category></tds:GetCapabilities>",
    );
    const service = (name: string, fallback: string) =>
      pathOf(element(element(caps, name) ?? "", "XAddr"), fallback);
    const media = service("Media", "/onvif/media_service");
    const ptz = service("PTZ", "/onvif/ptz_service");
    let profile = this.config.profile;
    if (!profile) {
      const xml = await this.soap.call(media, "<trt:GetProfiles/>");
      const profiles = xml.split(/(?=<(?:[\w-]+:)?Profiles\s)/).slice(1);
      const usable =
        profiles.find((p) => p.includes("PTZConfiguration")) ?? profiles[0];
      profile = usable && attribute(usable, "Profiles", "token");
    }
    if (!profile) {
      throw new CameraError("protocol", "camera reports no media profile");
    }
    return { media, ptz, profile };
  }

  private async ptz(operation: string, inner = ""): Promise<string> {
    const { ptz, profile } = await this.connect();
    return this.soap.call(
      ptz,
      `<tptz:${operation}><tptz:ProfileToken>${escapeXml(profile)}</tptz:ProfileToken>${inner}</tptz:${operation}>`,
    );
  }

  /** The video source that text overlays are attached to. */
  private async videoSource(): Promise<string> {
    const { media, profile } = await this.connect();
    const xml = await this.soap.call(media, "<trt:GetProfiles/>");
    const own = xml
      .split(/(?=<(?:[\w-]+:)?Profiles\s)/)
      .find((p) => attribute(p, "Profiles", "token") === profile);
    const token = own && attribute(own, "VideoSourceConfiguration", "token");
    if (!token) throw new CameraError("protocol", "camera has no text overlay");
    return token;
  }

  async info(): Promise<CameraInfo> {
    const xml = await this.soap.call(
      "/onvif/device_service",
      "<tds:GetDeviceInformation/>",
    );
    const make = element(xml, "Manufacturer");
    const model = element(xml, "Model");
    return {
      ...(make && { make: unescapeXml(make) }),
      ...(model && { model: unescapeXml(model) }),
    };
  }

  captionPrepare(): Promise<CaptionMemo> {
    return Promise.resolve({});
  }

  /** One text overlay per line, top left. ONVIF cameras keep their font size. */
  async caption(
    content: Caption | undefined,
    memo: CaptionMemo,
  ): Promise<CaptionMemo> {
    const { media } = await this.connect();
    const old = memo.tokens?.split(",") ?? [];
    const lines = content?.lines ?? [];
    const source = lines.length ? await this.videoSource() : "";
    const tokens: string[] = [];
    for (const [i, line] of lines.entries()) {
      const osd = (token: string) =>
        `<trt:OSD token="${escapeXml(token)}">` +
        `<tt:VideoSourceConfigurationToken>${escapeXml(source)}</tt:VideoSourceConfigurationToken>` +
        `<tt:Type>Text</tt:Type><tt:Position><tt:Type>Custom</tt:Type>` +
        `<tt:Pos x="-0.97" y="${fixed(0.9 - i * 0.09)}"/></tt:Position>` +
        `<tt:TextString><tt:Type>Plain</tt:Type>` +
        `<tt:PlainText>${escapeXml(line)}</tt:PlainText></tt:TextString></trt:OSD>`;
      const existing = old[i];
      if (existing) {
        await this.soap.call(
          media,
          `<trt:SetOSD>${osd(existing)}</trt:SetOSD>`,
        );
        tokens.push(existing);
        continue;
      }
      const xml = await this.soap.call(
        media,
        `<trt:CreateOSD>${osd("")}</trt:CreateOSD>`,
      );
      const token = element(xml, "OSDToken");
      if (!token)
        throw new CameraError("protocol", "camera refused the text overlay");
      tokens.push(unescapeXml(token));
    }
    for (const token of old.slice(lines.length)) {
      await this.soap.call(
        media,
        `<trt:DeleteOSD><trt:OSDToken>${escapeXml(token)}</trt:OSDToken></trt:DeleteOSD>`,
      );
    }
    return tokens.length ? { tokens: tokens.join(",") } : {};
  }

  async caps(): Promise<CameraCaps> {
    await this.connect();
    return {
      limits: {
        panMin: Math.min(this.pan.atMin, this.pan.atMax),
        panMax: Math.max(this.pan.atMin, this.pan.atMax),
        tiltMin: Math.min(this.tilt.atMin, this.tilt.atMax),
        tiltMax: Math.max(this.tilt.atMin, this.tilt.atMax),
        zoomMin: 1,
        zoomMax: this.zoomMax,
        hfovWide: this.config.hfovWide ?? 60,
      },
      feedback: "commanded",
      presets: true,
      maxPanSpeed: PAN_SPEED * this.speed,
      maxTiltSpeed: TILT_SPEED * this.speed,
      snapshot: true,
    };
  }

  async pose(): Promise<CameraPose> {
    if (this.commanded) {
      const { until, ...pose } = this.commanded;
      return { ...pose, moving: this.now() < until };
    }
    const xml = await this.ptz("GetStatus");
    const x = Number(attribute(xml, "PanTilt", "x"));
    const y = Number(attribute(xml, "PanTilt", "y"));
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new CameraError("protocol", "camera status has no position");
    }
    const z = Number(attribute(xml, "Zoom", "x") ?? 0);
    const state = element(element(xml, "MoveStatus") ?? "", "PanTilt");
    return {
      pan: toDegrees(x, this.pan),
      tilt: toDegrees(y, this.tilt),
      zoom: Math.max(
        1,
        this.zoomAtZero +
          (Number.isFinite(z) ? z : 0) * (this.zoomMax - this.zoomAtZero),
      ),
      moving: state !== undefined && state !== "IDLE",
    };
  }

  async moveAbsolute(target: {
    pan: number;
    tilt: number;
    zoom?: number;
  }): Promise<void> {
    const { limits, maxPanSpeed, maxTiltSpeed } = await this.caps();
    if (
      !(target.pan >= limits.panMin && target.pan <= limits.panMax) ||
      !(target.tilt >= limits.tiltMin && target.tilt <= limits.tiltMax)
    ) {
      throw new CameraError("range", "target is outside the camera's limits");
    }
    const from = await this.pose().catch(() => undefined);
    const zoom = Math.min(
      this.zoomMax,
      Math.max(1, target.zoom ?? from?.zoom ?? 1),
    );
    const zoomXml =
      this.zoomMax > 1
        ? `<tt:Zoom x="${fixed((zoom - this.zoomAtZero) / (this.zoomMax - this.zoomAtZero))}"/>`
        : "";
    await this.ptz(
      "AbsoluteMove",
      `<tptz:Position><tt:PanTilt x="${fixed(toUnit(target.pan, this.pan))}" y="${fixed(toUnit(target.tilt, this.tilt))}"/>${zoomXml}</tptz:Position>` +
        `<tptz:Speed><tt:PanTilt x="${this.speed}" y="${this.speed}"/></tptz:Speed>`,
    );
    const seconds = from
      ? Math.max(
          Math.abs(target.pan - from.pan) / maxPanSpeed,
          Math.abs(target.tilt - from.tilt) / maxTiltSpeed,
        )
      : 0;
    this.moving = false;
    this.commanded = {
      pan: target.pan,
      tilt: target.tilt,
      zoom,
      until: this.now() + seconds * 1000 + SETTLE_MS,
    };
  }

  async moveVelocity(velocity: { pan: number; tilt: number }): Promise<void> {
    const clamp = (v: number) => Math.min(1, Math.max(-1, v));
    const x = clamp(velocity.pan) * Math.sign(this.pan.atMax - this.pan.atMin);
    const y =
      clamp(velocity.tilt) * Math.sign(this.tilt.atMax - this.tilt.atMin);
    if (velocity.pan === 0 && velocity.tilt === 0) {
      if (this.moving) await this.stop();
      return;
    }
    this.commanded = undefined;
    this.moving = true;
    await this.ptz(
      "ContinuousMove",
      `<tptz:Velocity><tt:PanTilt x="${x || 0}" y="${y || 0}"/></tptz:Velocity><tptz:Timeout>PT10S</tptz:Timeout>`,
    );
  }

  async stop(): Promise<void> {
    this.commanded = undefined;
    this.moving = false;
    await this.ptz(
      "Stop",
      "<tptz:PanTilt>true</tptz:PanTilt><tptz:Zoom>true</tptz:Zoom>",
    );
  }

  async gotoPreset(token: string): Promise<void> {
    if (!/^[\w.-]{1,64}$/.test(token)) {
      throw new CameraError("range", "preset token is not valid");
    }
    this.commanded = undefined;
    await this.ptz(
      "GotoPreset",
      `<tptz:PresetToken>${token}</tptz:PresetToken>`,
    );
  }

  async snapshot(): Promise<{ contentType: string; data: Buffer }> {
    const { media, profile } = await this.connect();
    const xml = await this.soap.call(
      media,
      `<trt:GetSnapshotUri><trt:ProfileToken>${escapeXml(profile)}</trt:ProfileToken></trt:GetSnapshotUri>`,
    );
    const uri = element(xml, "Uri");
    if (!uri) throw new CameraError("protocol", "camera offers no snapshot");
    // Only the path is used: credentials must not follow a URL to another host.
    const res = await this.soap.get(pathOf(uri, "/"));
    if (res.status >= 400)
      throw new CameraError("http", `camera answered HTTP ${res.status}`);
    return { contentType: res.contentType || "image/jpeg", data: res.body };
  }

  close(): void {
    this.services = undefined;
    this.commanded = undefined;
  }
}
