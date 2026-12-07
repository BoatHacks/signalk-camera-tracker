import { describe, expect, it } from "vitest";
import { Publisher } from "../../src/api/publish.js";
import type { TrackerSnapshot } from "../../src/tracker/tracker.js";

const snap = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
  cameraId: "mast",
  state: "tracking",
  updatedAt: 0,
  ...over,
});

function setup() {
  const sent: { path: string; value: unknown }[] = [];
  const publisher = new Publisher((delta) => {
    for (const u of delta.updates) sent.push(...u.values);
  });
  const value = (path: string) => sent.filter((v) => v.path === path).at(-1);
  return { publisher, sent, value };
}

describe("Publisher", () => {
  it("publishes state, target and aim in Signal K units", () => {
    const { publisher, value } = setup();
    publisher.publish(
      snap({
        target: {
          kind: "ais",
          id: "urn:x",
          label: "Sea Wolf",
          position: { lat: 0, lon: 0 },
        },
        aim: {
          pan: 90,
          tilt: 45,
          zoom: 2,
          reachable: true,
          info: {
            range: 1000,
            bearingTrue: 1.5,
            relativeBearing: 0,
            depression: 0,
          },
        },
      }),
    );
    const base = "sensors.cameraTracker.mast";
    expect(value(`${base}.state`)?.value).toBe("tracking");
    expect(value(`${base}.targetId`)?.value).toBe("urn:x");
    expect(value(`${base}.pan`)?.value).toBeCloseTo(Math.PI / 2, 9);
    expect(value(`${base}.tilt`)?.value).toBeCloseTo(Math.PI / 4, 9);
    expect(value(`${base}.zoom`)?.value).toBe(2);
    expect(value(`${base}.bearing`)?.value).toBe(1.5);
    expect(value(`${base}.range`)?.value).toBe(1000);
  });

  it("clears values that no longer apply", () => {
    const { publisher, value } = setup();
    publisher.publish(snap({ state: "idle" }));
    expect(value("sensors.cameraTracker.mast.targetId")?.value).toBeNull();
    expect(value("sensors.cameraTracker.mast.range")?.value).toBeNull();
  });

  it("raises a notification for trouble and clears it once", () => {
    const { publisher, sent, value } = setup();
    const path = "notifications.sensors.cameraTracker.mast";
    publisher.publish(snap());
    expect(value(path)).toBeUndefined();
    publisher.publish(
      snap({ state: "error", error: "camera is not reachable" }),
    );
    expect(value(path)?.value).toMatchObject({
      state: "warn",
      message: expect.stringContaining("not reachable") as unknown,
    });
    publisher.publish(snap());
    expect(value(path)?.value).toMatchObject({ state: "normal" });
    const count = sent.filter((v) => v.path === path).length;
    publisher.publish(snap());
    expect(sent.filter((v) => v.path === path)).toHaveLength(count);
  });
});

describe("collision alerts", () => {
  it("says whether one is driving the camera", () => {
    const { publisher, value } = setup();
    const path = "sensors.cameraTracker.mast.collisionAlert";
    publisher.publish(snap({ collisionAlert: true }));
    expect(value(path)?.value).toBe(true);
    publisher.publish(snap());
    expect(value(path)?.value).toBe(false);
  });
});
