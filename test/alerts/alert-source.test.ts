import { describe, expect, it } from "vitest";
import { readAlerts } from "../../src/alerts/alert-source.js";
import { boat, fakeData, leaf } from "../helpers/fake-data.js";

const SHIP = "urn:mrn:imo:mmsi:244060000";

const read = (closestApproach: unknown, level = "alert" as const) =>
  readAlerts(
    fakeData(boat({ notifications: { navigation: { closestApproach } } })),
    level,
  );

describe("readAlerts", () => {
  it("reads a Collision Alerts notification", () => {
    expect(
      read({
        [SHIP]: leaf({
          state: "alarm",
          data: { targetRef: `vessels.${SHIP}`, tcpa: 90 },
          status: { acknowledged: false, silenced: false },
        }),
      }),
    ).toEqual([
      {
        key: SHIP,
        level: "alarm",
        target: { kind: "ais", id: SHIP },
        tcpa: 90,
        quiet: false,
      },
    ]);
  });

  it("reads a derived-data notification and falls back to the path", () => {
    const alerts = read({
      a: leaf({ state: "warn", other: `vessels.${SHIP}` }),
      [SHIP]: leaf({ state: "alert" }),
    });
    expect(alerts.map((a) => a.target)).toEqual([
      { kind: "ais", id: SHIP },
      { kind: "ais", id: SHIP },
    ]);
    expect(alerts[0]?.tcpa).toBeUndefined();
  });

  it("takes a sensor target, also under a path with dots", () => {
    const alerts = read({
      "radar:1": {
        "2": leaf({
          state: "alarm",
          data: { targetRef: "targets.radar:1.2" },
        }),
      },
    });
    expect(alerts).toMatchObject([
      { key: "radar:1.2", target: { kind: "fused", id: "radar:1.2" } },
    ]);
  });

  it("counts acknowledged and silenced alerts as quiet", () => {
    const alerts = read({
      a: leaf({ state: "alarm", status: { acknowledged: true } }),
      b: leaf({ state: "alarm", status: { silenced: true } }),
    });
    expect(alerts.map((a) => a.quiet)).toEqual([true, true]);
  });

  it("ignores cleared, lower-level and damaged entries", () => {
    const tree = {
      a: leaf({ state: "normal" }),
      b: leaf({ state: "warn" }),
      c: leaf(null),
      d: "junk",
    };
    expect(read(tree, "alarm" as never)).toEqual([]);
    expect(read(undefined)).toEqual([]);
  });
});
