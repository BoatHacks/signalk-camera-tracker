import { describe, expect, it } from "vitest";
import { composeCaption } from "../../src/caption/compose.js";
import type { TrackerSnapshot } from "../../src/tracker/tracker.js";

const SHIP = "urn:mrn:imo:mmsi:244060000";

function snapshot(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    cameraId: "mast",
    state: "tracking",
    updatedAt: 0,
    target: {
      kind: "ais",
      id: SHIP,
      label: "Sea Wolf",
      position: { lat: 40, lon: 0 },
      speed: 3.2,
    },
    aim: {
      pan: 0,
      tilt: 0,
      zoom: 1,
      reachable: true,
      info: {
        range: 648,
        bearingTrue: Math.PI / 4,
        relativeBearing: 0,
        depression: 0,
      },
    },
    ...over,
  };
}

const target = (over: object) => ({
  target: { ...snapshot().target!, ...over },
});

describe("composeCaption", () => {
  it("shows name and MMSI in the small font", () => {
    expect(composeCaption(snapshot())).toEqual({
      lines: ["Sea Wolf", "MMSI 244060000"],
      small: true,
    });
  });

  it("does not repeat the MMSI of a vessel without a name", () => {
    for (const label of [SHIP, "244060000"]) {
      expect(composeCaption(snapshot(target({ label })))?.lines).toEqual([
        "MMSI 244060000",
      ]);
    }
  });

  it("shows the name alone for a target without an MMSI", () => {
    const shot = snapshot(
      target({ kind: "position", id: "position", label: "Harbour light" }),
    );
    expect(composeCaption(shot)?.lines).toEqual(["Harbour light"]);
  });

  it("adds motion, CPA and TCPA during a collision alert", () => {
    expect(
      composeCaption(snapshot({ collisionAlert: true }), {
        cpa: 93,
        tcpa: 203,
      }),
    ).toEqual({
      lines: [
        "COLLISION ALERT  Sea Wolf",
        "650 m  045°  6.2 kn",
        "CPA 90 m  TCPA 3:20",
      ],
      small: false,
    });
  });

  it("uses nautical miles from one mile, and omits what is unknown", () => {
    const shot = snapshot({
      collisionAlert: true,
      ...target({ speed: undefined }),
    });
    shot.aim!.info.range = 2778;
    expect(composeCaption(shot, { tcpa: -5 })?.lines).toEqual([
      "COLLISION ALERT  Sea Wolf",
      "1.5 nm  045°",
    ]);
  });

  it("is empty unless the camera is looking at a target", () => {
    for (const state of ["idle", "out-of-range", "lost", "error"] as const) {
      expect(composeCaption(snapshot({ state }))).toBeUndefined();
    }
    expect(composeCaption(snapshot({ state: "acquiring" }))).toBeDefined();
  });

  it("keeps lines short and free of the camera's line separator", () => {
    const [line] = composeCaption(
      snapshot(target({ label: `A|B\n${"x".repeat(80)}` })),
    )!.lines;
    expect(line).toHaveLength(48);
    expect(line!.startsWith("A B x")).toBe(true);
  });
});
