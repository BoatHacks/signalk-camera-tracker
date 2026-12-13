import { describe, expect, it } from "vitest";
import { SCHEMA_DEFAULTS, buildSchema, mergeSettings } from "../src/config.js";

describe("mergeSettings", () => {
  it("returns the SPEC §9 defaults for empty or missing input", () => {
    for (const raw of [undefined, null, {}, "junk", 42]) {
      const { settings, warnings } = mergeSettings(raw);
      expect(settings).toEqual(SCHEMA_DEFAULTS);
      expect(warnings).toEqual([]);
    }
    expect(SCHEMA_DEFAULTS).toMatchObject({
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
      resumeTracking: false,
    });
  });

  it("keeps valid overrides", () => {
    const { settings } = mergeSettings({ tickRateHz: 2, resumeTracking: true });
    expect(settings.tickRateHz).toBe(2);
    expect(settings.resumeTracking).toBe(true);
    expect(settings.lostToHomeSeconds).toBe(60);
  });

  it("clamps out-of-range numbers and warns", () => {
    const { settings, warnings } = mergeSettings({
      tickRateHz: 500,
      zoomFillFraction: -1,
      maxSlewSpeedFraction: 7,
    });
    expect(settings.tickRateHz).toBe(10);
    expect(settings.zoomFillFraction).toBe(0.05);
    expect(settings.maxSlewSpeedFraction).toBe(1);
    expect(warnings).toHaveLength(3);
  });

  it("falls back to the default for non-numeric values and warns", () => {
    const { settings, warnings } = mergeSettings({
      tickRateHz: "fast",
      aisStaleSeconds: NaN,
    });
    expect(settings.tickRateHz).toBe(4);
    expect(settings.aisStaleSeconds).toBe(600);
    expect(warnings).toHaveLength(2);
  });

  it("does not mutate its input or share state with the defaults", () => {
    const raw = { cameras: [], tickRateHz: 3 };
    const before = JSON.stringify(raw);
    const a = mergeSettings(raw).settings;
    expect(JSON.stringify(raw)).toBe(before);
    a.cameras.push({} as never);
    expect(SCHEMA_DEFAULTS.cameras).toEqual([]);
    expect(mergeSettings({}).settings.cameras).toEqual([]);
  });
});

describe("mergeSettings cameras", () => {
  const valid = {
    id: "mast",
    name: "Mast camera",
    backend: "dahua",
    address: "192.0.2.20",
    user: "ptz",
    password: "secret",
  };

  it("fills mounting defaults for a minimal camera", () => {
    const { settings, warnings } = mergeSettings({ cameras: [valid] });
    expect(warnings).toEqual([]);
    expect(settings.cameras).toHaveLength(1);
    expect(settings.cameras[0]).toMatchObject({
      id: "mast",
      backend: "dahua",
      mounting: {
        offsetX: 0,
        offsetY: 0,
        panZero: 0,
        panSign: 1,
        orientation: "upright",
      },
    });
    expect(settings.cameras[0]?.mounting.height).toBeUndefined();
  });

  it("keeps an explicit mounting height and orientation", () => {
    const { settings } = mergeSettings({
      cameras: [
        {
          ...valid,
          mounting: { height: 14.2, orientation: "inverted", panSign: -1 },
        },
      ],
    });
    expect(settings.cameras[0]?.mounting).toMatchObject({
      height: 14.2,
      orientation: "inverted",
      panSign: -1,
    });
  });

  it("has panorama mode off, with no pictures at night, within bounds", () => {
    const one = (extra: object) =>
      mergeSettings({ cameras: [{ ...valid, ...extra }] }).settings.cameras[0]!;
    expect(one({}).panorama).toBe(false);
    expect(one({}).panoramaNight).toBe("off");
    expect(one({ panorama: true }).panorama).toBe(true);
    expect(one({ panoramaNight: "camera" }).panoramaNight).toBe("camera");
    expect(one({ panoramaNight: "bright" }).panoramaNight).toBe("off");
    const { settings } = mergeSettings({});
    expect(settings).toMatchObject({
      panoramaIntervalMinutes: 60,
      panoramaStepDegrees: 60,
    });
    expect(
      mergeSettings({ panoramaIntervalMinutes: 1, panoramaStepDegrees: 5 })
        .settings,
    ).toMatchObject({ panoramaIntervalMinutes: 5, panoramaStepDegrees: 15 });
    expect(
      mergeSettings({ panoramaIntervalMinutes: 9999, panoramaStepDegrees: 400 })
        .settings,
    ).toMatchObject({
      panoramaIntervalMinutes: 1440,
      panoramaStepDegrees: 180,
    });
  });

  it("has video of collision alerts off, with 5 GB of room, within bounds", () => {
    const one = (extra: object) =>
      mergeSettings({ cameras: [{ ...valid, ...extra }] }).settings.cameras[0]!;
    expect(one({}).alertVideo).toBe(false);
    expect(one({ alertVideo: true }).alertVideo).toBe(true);
    expect(one({ alertVideo: "yes" }).alertVideo).toBe(false);
    expect(mergeSettings({}).settings.videoMaxGigabytes).toBe(5);
    expect(
      mergeSettings({ videoMaxGigabytes: 0 }).settings.videoMaxGigabytes,
    ).toBe(0.1);
    expect(
      mergeSettings({ videoMaxGigabytes: 9999 }).settings.videoMaxGigabytes,
    ).toBe(500);
  });

  it("has man-overboard tracking off by default", () => {
    const one = (extra: object) =>
      mergeSettings({ cameras: [{ ...valid, ...extra }] }).settings.cameras[0]!;
    expect(one({}).trackMob).toBe(false);
    expect(one({ trackMob: true }).trackMob).toBe(true);
  });

  it("has the passage album off, with its settings within bounds", () => {
    const { settings } = mergeSettings({ cameras: [valid] });
    expect(settings.cameras[0]?.album).toBe(false);
    expect(settings).toMatchObject({
      albumIntervalMinutes: 15,
      albumVesselMetres: 500,
      albumVesselHours: 12,
      albumUnderWayKnots: 1.5,
    });
    expect(
      mergeSettings({ cameras: [{ ...valid, album: true }] }).settings
        .cameras[0]?.album,
    ).toBe(true);
    expect(
      mergeSettings({
        albumIntervalMinutes: 5000,
        albumVesselMetres: 99_999,
        albumVesselHours: 0,
        albumUnderWayKnots: -1,
      }).settings,
    ).toMatchObject({
      albumIntervalMinutes: 1440,
      albumVesselMetres: 5000,
      albumVesselHours: 1,
      albumUnderWayKnots: 0,
    });
  });

  it("has spoken warnings off, and quiet hours that mean nothing by default", () => {
    const { settings } = mergeSettings({ cameras: [valid] });
    expect(settings.cameras[0]?.spokenWarnings).toBe(false);
    expect(settings.speechQuietFromHour).toBe(0);
    expect(settings.speechQuietToHour).toBe(0);
    expect(
      mergeSettings({ cameras: [{ ...valid, spokenWarnings: true }] }).settings
        .cameras[0]?.spokenWarnings,
    ).toBe(true);
    const out = mergeSettings({
      speechQuietFromHour: 30,
      speechQuietToHour: -3,
    }).settings;
    expect(out).toMatchObject({
      speechQuietFromHour: 23,
      speechQuietToHour: 0,
    });
  });

  it("has the loudhailer off, and keeps the speaker volume within 1 to 100", () => {
    const one = (extra: object) =>
      mergeSettings({ cameras: [{ ...valid, ...extra }] }).settings.cameras[0]!;
    expect(one({}).loudhailer).toBe(false);
    expect(one({}).speakerVolume).toBe(30);
    expect(one({ loudhailer: true }).loudhailer).toBe(true);
    expect(one({ speakerVolume: 250 }).speakerVolume).toBe(100);
    expect(one({ speakerVolume: 0 }).speakerVolume).toBe(1);
    expect(one({ speakerVolume: "loud" }).speakerVolume).toBe(30);
  });

  it("has the lookout round off, and bounds its settings", () => {
    const { settings } = mergeSettings({ cameras: [valid] });
    expect(settings.cameras[0]?.lookout).toBe(false);
    expect(SCHEMA_DEFAULTS).toMatchObject({
      lookoutRangeMetres: 5556,
      lookoutDwellSeconds: 10,
      lookoutMaxVessels: 8,
    });
    expect(
      mergeSettings({ cameras: [{ ...valid, lookout: true }] }).settings
        .cameras[0]?.lookout,
    ).toBe(true);
    const out = mergeSettings({
      lookoutRangeMetres: 10,
      lookoutDwellSeconds: 9999,
      lookoutMaxVessels: 100,
    }).settings;
    expect(out).toMatchObject({
      lookoutRangeMetres: 500,
      lookoutDwellSeconds: 300,
      lookoutMaxVessels: 20,
    });
  });

  it("keeps the down angle of the view buttons within 0 to 90 degrees", () => {
    const angle = (viewDownAngle: unknown) =>
      mergeSettings({ cameras: [{ ...valid, viewDownAngle }] }).settings
        .cameras[0]?.viewDownAngle;
    expect(angle(35)).toBe(35);
    expect(angle(0)).toBe(0);
    expect(angle(120)).toBe(90);
    expect(angle(-5)).toBe(0);
    expect(angle("steep")).toBeUndefined();
    expect(angle(undefined)).toBeUndefined();
  });

  it("keeps a plausible hfovWide and ignores an implausible one", () => {
    const ok = mergeSettings({ cameras: [{ ...valid, hfovWide: 98 }] });
    expect(ok.settings.cameras[0]?.hfovWide).toBe(98);
    const bad = mergeSettings({ cameras: [{ ...valid, hfovWide: 500 }] });
    expect(bad.settings.cameras[0]?.hfovWide).toBeUndefined();
  });

  it("keeps a plausible ONVIF mapping and ignores implausible values", () => {
    const { settings } = mergeSettings({
      cameras: [
        {
          ...valid,
          onvif: { panAtMin: 355, panAtMax: 0, tiltAtMin: 999, zoomMax: 5 },
        },
      ],
    });
    expect(settings.cameras[0]?.onvif).toEqual({
      panAtMin: 355,
      panAtMax: 0,
      zoomMax: 5,
    });
  });

  it("keeps a zoom calibration sorted by the reported value", () => {
    const { settings, warnings } = mergeSettings({
      cameras: [
        {
          ...valid,
          zoomCalibration: [
            { reported: 3.95, actual: 2.9 },
            { reported: 2.4, actual: 1.85 },
            { reported: "x" },
          ],
        },
      ],
    });
    expect(settings.cameras[0]?.zoomCalibration).toEqual([
      { reported: 2.4, actual: 1.85 },
      { reported: 3.95, actual: 2.9 },
    ]);
    expect(warnings).toHaveLength(1);
  });

  it("ignores a zoom calibration that does not rise steadily", () => {
    const { settings, warnings } = mergeSettings({
      cameras: [
        {
          ...valid,
          zoomCalibration: [
            { reported: 2, actual: 3 },
            { reported: 3, actual: 2 },
          ],
        },
      ],
    });
    expect(settings.cameras[0]).toBeDefined();
    expect(settings.cameras[0]?.zoomCalibration).toBeUndefined();
    expect(warnings).toHaveLength(1);
  });

  it("drops invalid cameras with a warning", () => {
    const { settings, warnings } = mergeSettings({
      cameras: [
        valid,
        { ...valid, id: "" },
        { ...valid, id: "x", backend: "hikvision" },
        { ...valid, id: "y", address: "" },
        "junk",
      ],
    });
    expect(settings.cameras.map((c) => c.id)).toEqual(["mast"]);
    expect(warnings).toHaveLength(4);
  });

  it("drops a camera id that cannot be part of a Signal K path", () => {
    const { settings, warnings } = mergeSettings({
      cameras: [{ ...valid, id: "mast.one" }],
    });
    expect(settings.cameras).toEqual([]);
    expect(warnings).toHaveLength(1);
  });

  it("drops duplicate camera ids, keeping the first", () => {
    const { settings, warnings } = mergeSettings({
      cameras: [valid, { ...valid, name: "Second" }],
    });
    expect(settings.cameras).toHaveLength(1);
    expect(settings.cameras[0]?.name).toBe("Mast camera");
    expect(warnings).toHaveLength(1);
  });

  it("does not put the password into warnings", () => {
    const { warnings } = mergeSettings({
      cameras: [{ ...valid, id: "", password: "hunter2" }],
    });
    expect(warnings.join(" ")).not.toContain("hunter2");
  });
});

describe("buildSchema", () => {
  it("is an object schema whose defaults match SCHEMA_DEFAULTS", () => {
    const schema = buildSchema();
    expect(schema.type).toBe("object");
    expect(schema.properties.tickRateHz.default).toBe(
      SCHEMA_DEFAULTS.tickRateHz,
    );
    expect(schema.properties.cameras.type).toBe("array");
    expect(schema.properties.cameras.items.properties).toHaveProperty(
      "zoomCalibration",
    );
    expect(schema.properties.cameras.items.required).toEqual(
      expect.arrayContaining(["id", "backend", "address"]),
    );
  });
});

describe("disabled cameras", () => {
  const camera = { id: "mast", backend: "dahua", address: "x" };

  it("leaves out a camera that is switched off, without a warning", () => {
    const { settings, warnings } = mergeSettings({
      cameras: [{ ...camera, enabled: false }],
    });
    expect(settings.cameras).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("keeps a camera that is on or does not say", () => {
    for (const enabled of [true, undefined]) {
      const { settings } = mergeSettings({
        cameras: [{ ...camera, enabled }],
      });
      expect(settings.cameras).toHaveLength(1);
    }
  });
});

describe("collision alert settings", () => {
  it("is off until switched on", () => {
    const { settings } = mergeSettings({
      cameras: [{ id: "a", backend: "dahua", address: "192.0.2.20" }],
    });
    expect(settings).toMatchObject({ alertLevel: "alarm", sirenSeconds: 3 });
    expect(settings.cameras[0]).toMatchObject({
      trackAlerts: false,
      siren: false,
    });
  });

  it("reads the level, duration and camera switches", () => {
    const { settings, warnings } = mergeSettings({
      alertLevel: "loud",
      sirenSeconds: 99,
      cameras: [
        {
          id: "a",
          backend: "dahua",
          address: "192.0.2.20",
          trackAlerts: true,
          siren: true,
        },
      ],
    });
    expect(settings).toMatchObject({ alertLevel: "alarm", sirenSeconds: 10 });
    expect(settings.cameras[0]).toMatchObject({
      trackAlerts: true,
      siren: true,
    });
    expect(warnings).toHaveLength(2);
    expect(mergeSettings({ alertLevel: "warn" }).settings.alertLevel).toBe(
      "warn",
    );
  });
});
