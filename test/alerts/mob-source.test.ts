import { describe, expect, it } from "vitest";
import { newestMob, readMobs } from "../../src/alerts/mob-source.js";
import { fakeData, leaf } from "../helpers/fake-data.js";

const self = "urn:mrn:imo:mmsi:111111111";
const tree = (notifications: unknown) =>
  fakeData({ vessels: { [self]: { notifications } } }, `vessels.${self}`);

describe("man-overboard alarms", () => {
  it("are read from notifications.mob.<id>, with the position", () => {
    const data = tree({
      mob: {
        "abc-1": leaf({
          state: "emergency",
          message: "MOB",
          position: { latitude: 40.1, longitude: 0.2 },
        }),
      },
    });
    expect(readMobs(data)).toEqual([
      expect.objectContaining({
        key: "abc-1",
        position: { lat: 40.1, lon: 0.2 },
      }),
    ]);
  });

  it("are read from a plain notifications.mob, without a position", () => {
    const data = tree({ mob: leaf({ state: "emergency", message: "MOB" }) });
    const [alarm] = readMobs(data);
    expect(alarm!.key).toBe("mob");
    expect(alarm!.position).toBeUndefined();
  });

  it("find the position under data too", () => {
    const data = tree({
      mob: {
        x: leaf({
          state: "alarm",
          data: { position: { latitude: 1, longitude: 2 } },
        }),
      },
    });
    expect(readMobs(data)[0]!.position).toEqual({ lat: 1, lon: 2 });
  });

  it("count while raised, not once back to normal", () => {
    const data = tree({
      mob: { a: leaf({ state: "normal" }), b: leaf({ state: "emergency" }) },
    });
    expect(readMobs(data).map((m) => m.key)).toEqual(["b"]);
    expect(readMobs(tree({ mob: leaf({ state: "normal" }) }))).toEqual([]);
    expect(readMobs(tree({}))).toEqual([]);
  });

  it("ignore a position that is not one", () => {
    const data = tree({
      mob: { a: leaf({ state: "emergency", position: { latitude: "x" } }) },
    });
    expect(readMobs(data)[0]!.position).toBeUndefined();
  });

  it("have the newest one picked by time", () => {
    const old = {
      ...leaf({ state: "emergency" }),
      timestamp: "2026-12-10T10:00:00Z",
    };
    const fresh = {
      ...leaf({ state: "emergency" }),
      timestamp: "2026-12-10T10:05:00Z",
    };
    const data = tree({ mob: { old, fresh } });
    expect(newestMob(readMobs(data))!.key).toBe("fresh");
    expect(newestMob([])).toBeUndefined();
  });
});
