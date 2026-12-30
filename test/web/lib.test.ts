import { describe, expect, it } from "vitest";
import {
  invertedByHost,
  backoffDelay,
  formatClock,
  formatDate,
  formatSpeed,
  isReadOnly,
  parseFormula,
  themeFor,
  updateList,
  zoomTicks,
  formatAge,
  formatBearing,
  formatRange,
  jogVector,
  parseLatLon,
  positionTarget,
  stateText,
  waypointList,
} from "../../public/lib.js";

describe("webapp helpers", () => {
  it("formats range, bearing and age", () => {
    expect(formatRange(250)).toBe("250 m");
    expect(formatRange(3704)).toBe("3.7 km");
    const nm = { formula: "value * 0.000539957", symbol: "nm" };
    expect(formatRange(3704, nm)).toBe("2 nm");
    expect(formatRange(3704, { formula: "alert(1)", symbol: "x" })).toBe(
      "3.7 km",
    );
    expect(formatBearing(Math.PI / 2)).toBe("090°");
    expect(formatBearing(-0.001)).toBe("000°");
    expect(formatAge(4_000)).toBe("4 s");
    expect(formatAge(200_000)).toBe("3 min");
  });

  it("turns a pad direction into a velocity", () => {
    expect(jogVector("left", 0.5)).toEqual({ pan: -0.5, tilt: 0 });
    expect(jogVector("up", 1)).toEqual({ pan: 0, tilt: -1 });
    expect(jogVector("right", 1, -1)).toEqual({ pan: -1, tilt: 0 });
  });

  it("reads a position and refuses nonsense", () => {
    expect(parseLatLon("40.5", " -1.25 ")).toEqual({
      latitude: 40.5,
      longitude: -1.25,
    });
    expect(parseLatLon("40,5", "1")).toEqual({ latitude: 40.5, longitude: 1 });
    expect(parseLatLon("", "1")).toBeUndefined();
    expect(parseLatLon("95", "1")).toBeUndefined();
    expect(positionTarget({ latitude: 1, longitude: 2 })).toEqual({
      kind: "position",
      position: { latitude: 1, longitude: 2 },
    });
  });
});

describe("waypointList", () => {
  const point = (coordinates: unknown, name?: string) => ({
    ...(name && { name }),
    feature: { geometry: { type: "Point", coordinates } },
  });

  it("reads Signal K waypoint resources, sorted by name", () => {
    expect(
      waypointList({
        b: point([0.7, 40.7], "Reef"),
        a: point([0.6, 40.6], "Buoy"),
        c: point([0.5, 40.5]),
        d: point("junk", "Broken"),
        e: null,
      }),
    ).toEqual([
      { name: "Buoy", latitude: 40.6, longitude: 0.6 },
      { name: "Reef", latitude: 40.7, longitude: 0.7 },
      { name: "Waypoint", latitude: 40.5, longitude: 0.5 },
    ]);
    expect(waypointList(undefined)).toEqual([]);
  });

  it("carries the name into the target", () => {
    const position = { latitude: 1, longitude: 2 };
    expect(positionTarget(position, "Buoy")).toEqual({
      kind: "position",
      position,
      name: "Buoy",
    });
  });
});

describe("console helpers", () => {
  it("parses arithmetic over value and nothing else", () => {
    expect(parseFormula("value * 1.94384")!(10)).toBeCloseTo(19.4384);
    expect(parseFormula("(value - 273.15) * 9 / 5 + 32")!(373.15)).toBeCloseTo(
      212,
    );
    expect(parseFormula("-value ^ 2")!(3)).toBe(9);
    for (const bad of ["", "value +", "(value", "globalThis", "value; 1"]) {
      expect(parseFormula(bad)).toBeUndefined();
    }
  });

  it("shows ship's time when the offset is known, otherwise UTC with Z", () => {
    const noon = Date.UTC(2026, 11, 7, 12, 0);
    expect(formatClock(noon)).toBe("12:00Z");
    expect(formatClock(noon, 200)).toBe("14:00");
    expect(formatClock(noon, "-930")).toBe("02:30");
  });

  it("backs off from 1 s to a minute with jitter", () => {
    expect(backoffDelay(0, 0)).toBe(1000);
    expect(backoffDelay(3, 0)).toBe(8000);
    expect(backoffDelay(20, 1)).toBe(72000);
  });

  it("never shows green unless the camera is tracking", () => {
    expect(themeFor("tracking")).toBe("theme-green");
    for (const state of ["idle", "offline", undefined]) {
      expect(themeFor(state)).toBe("theme-offline");
    }
    expect(themeFor("error")).toBe("theme-red");
  });

  it("reuses list rows across updates", () => {
    const made: string[] = [];
    const nodes = new Map<string, unknown>();
    const list = {
      children: [] as { dataset: Record<string, string> }[],
      insertBefore(node: never, before: never) {
        const kids = this.children.filter((k) => k !== node);
        const at = before ? kids.indexOf(before) : kids.length;
        kids.splice(at, 0, node);
        this.children = kids;
      },
    };
    const render = (keys: string[]) =>
      updateList(
        list as unknown as Element,
        keys,
        (k) => k,
        (k) => {
          made.push(k);
          const node = {
            dataset: {},
            remove: () => {
              list.children = list.children.filter((c) => c !== node);
            },
          };
          return node as unknown as HTMLElement;
        },
        (node, k) => nodes.set(k, node),
      );
    render(["a", "b"]);
    const a = nodes.get("a");
    render(["b", "c", "a"]);
    expect(made).toEqual(["a", "b", "c"]);
    expect(list.children.map((c) => c.dataset.key)).toEqual(["b", "c", "a"]);
    expect(nodes.get("a")).toBe(a);
  });
});

describe("stateText", () => {
  it("says so during a panorama round", () => {
    expect(stateText({ state: "idle", panorama: true })).toBe("panorama round");
  });

  it("says when it records video of an alert", () => {
    expect(
      stateText({ state: "tracking", collisionAlert: true, recording: true }),
    ).toBe("COLLISION ALERT: tracking (recording video)");
  });

  it("says when a collision alert drives the camera", () => {
    expect(stateText({ state: "tracking", collisionAlert: true })).toBe(
      "COLLISION ALERT: tracking",
    );
    expect(stateText({ state: "lost", error: "target stale" })).toBe(
      "lost: target stale",
    );
    expect(stateText({ state: "tracking", attitude: "stale" })).toBe(
      "tracking (no roll/pitch correction)",
    );
  });
});

describe("formatDate", () => {
  it("follows the ship's clock across midnight", () => {
    const ms = Date.parse("2026-12-07T23:30:00Z");
    expect(formatDate(ms)).toBe("2026-12-07");
    expect(formatDate(ms, 100)).toBe("2026-12-08");
  });
});

describe("isReadOnly", () => {
  const on = { authenticationRequired: true };
  it("is true without a login that may write", () => {
    expect(isReadOnly({ ...on, status: "notLoggedIn" })).toBe(true);
    expect(
      isReadOnly({ ...on, status: "loggedIn", userLevel: "readonly" }),
    ).toBe(true);
  });
  it("is false for writers and for a server without security", () => {
    expect(
      isReadOnly({ ...on, status: "loggedIn", userLevel: "readwrite" }),
    ).toBe(false);
    expect(isReadOnly({ authenticationRequired: false })).toBe(false);
    expect(isReadOnly(undefined)).toBe(false);
  });
});

describe("formatSpeed", () => {
  it("uses the server's unit, or knots", () => {
    expect(formatSpeed(5)).toBe("9.7 kn");
    expect(formatSpeed(5, { formula: "value * 3.6", symbol: "km/h" })).toBe(
      "18.0 km/h",
    );
  });
});

describe("zoomTicks", () => {
  it("numbers every other mark and keeps within the range", () => {
    expect(zoomTicks(1, 3).map((t) => t.label)).toEqual(
      "1×,,1.5×,,2×,,2.5×,,3×".split(","),
    );
    const long = zoomTicks(1, 30).filter((t) => t.label);
    expect(long.length).toBeLessThanOrEqual(8);
    expect(long.every((t) => t.at >= 0 && t.at <= 1)).toBe(true);
  });
});

describe("invertedByHost", () => {
  /** A page inside one frame per filter, the innermost first. */
  const framed = (...filters: string[]): Window => {
    let win: unknown = { frameElement: null };
    for (const filter of [...filters].reverse()) {
      const parent = win as object;
      Object.assign(parent, { getComputedStyle: () => ({ filter }) });
      win = { frameElement: {}, parent };
    }
    return win as Window;
  };

  it("is false on its own and in a frame that leaves the colours alone", () => {
    expect(invertedByHost(framed())).toBe(false);
    expect(invertedByHost(framed("none"))).toBe(false);
  });

  it("notices the dark and night colours of Signal K UI", () => {
    expect(invertedByHost(framed("invert(1) hue-rotate(180deg)"))).toBe(true);
    expect(
      invertedByHost(framed("invert(1) grayscale(1) brightness(0.55)")),
    ).toBe(true);
  });

  it("counts every frame around it", () => {
    expect(invertedByHost(framed("none", "invert(1)"))).toBe(true);
    expect(invertedByHost(framed("invert(1)", "invert(1)"))).toBe(false);
  });

  it("is false when the page around it cannot be read", () => {
    const win = {
      get frameElement(): never {
        throw new Error("cross-origin");
      },
    };
    expect(invertedByHost(win as unknown as Window)).toBe(false);
  });
});
