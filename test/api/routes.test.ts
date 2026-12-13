import { describe, expect, it } from "vitest";
import { registerRoutes, type Router } from "../../src/api/routes.js";
import { makeManager, SHIP } from "../helpers/fake-manager.js";
import { CameraError } from "../../src/camera/driver.js";

type Handler = Parameters<Router["get"]>[1];

function setup(started = true) {
  const routes = new Map<string, Handler>();
  const access = new Map<string, string>();
  const scoped = (level: string): Router => ({
    get: (p, h) => {
      routes.set(`GET ${p}`, h);
      access.set(`GET ${p}`, level);
    },
    post: (p, h) => {
      routes.set(`POST ${p}`, h);
      access.set(`POST ${p}`, level);
    },
  });
  const made = makeManager();
  registerRoutes({ ...scoped("admin"), access: scoped }, () =>
    started ? made.manager : undefined,
  );
  async function call(
    route: string,
    id?: string,
    body?: unknown,
    more: Record<string, string> = {},
  ) {
    const out: {
      status: number;
      body?: unknown;
      type?: string;
      file?: string;
    } = { status: 200 };
    const res = {
      status(code: number) {
        out.status = code;
        return res;
      },
      json(value: unknown) {
        out.body = value;
      },
      set(_name: string, value: string) {
        out.type = value;
        return res;
      },
      send(value: unknown) {
        out.body = value;
      },
      sendFile(path: string) {
        out.file = path;
      },
    };
    await routes.get(route)!(
      { params: { ...(id ? { id } : {}), ...more }, body },
      res,
    );
    return out;
  }
  return { call, access, ...made };
}

describe("routes", () => {
  it("opens reading to read-only users and control to read-write users", () => {
    const { access } = setup();
    expect(access.get("GET /cameras")).toBe("readonly");
    expect(access.get("POST /cameras/:id/track")).toBe("readwrite");
  });

  it("lists cameras and candidates", async () => {
    const { call } = setup();
    expect((await call("GET /cameras")).body).toHaveLength(2);
    expect((await call("GET /targets")).body).toHaveLength(1);
  });

  it("starts, reads and stops a session", async () => {
    const { call, manager } = setup();
    const started = await call("POST /cameras/:id/track", "mast", {
      target: { kind: "ais", id: SHIP },
    });
    expect(started.status).toBe(200);
    expect((await call("GET /cameras/:id/session", "mast")).body).toMatchObject(
      { state: "acquiring" },
    );
    await call("POST /cameras/:id/stop", "mast");
    expect(manager.session("mast")?.state).toBe("idle");
  });

  it("answers 404, 400, 502 and 503 as appropriate", async () => {
    const { call, drivers } = setup();
    expect((await call("GET /cameras/:id/session", "x")).status).toBe(404);
    expect((await call("POST /cameras/:id/track", "mast", {})).status).toBe(
      400,
    );
    drivers.get("mast")!.failNext = new CameraError(
      "network",
      "camera is not reachable",
    );
    expect((await call("POST /cameras/:id/home", "mast")).status).toBe(502);
    expect((await setup(false).call("GET /cameras")).status).toBe(503);
  });

  it("switches following the closest vessel", async () => {
    const { access, call } = setup();
    const route = "POST /cameras/:id/follow-closest";
    expect(access.get(route)).toBe("readwrite");
    const on = await call(route, "mast", { enabled: true });
    expect(on.body).toMatchObject({ followClosest: true });
    expect((await call(route, "mast", { enabled: "yes" })).status).toBe(400);
  });

  it("jogs and calibrates, calibration being admin-only", async () => {
    const { call, access, drivers } = setup();
    expect(access.get("POST /cameras/:id/calibrate-offset")).toBe("admin");
    expect(access.get("POST /cameras/:id/move")).toBe("readwrite");
    await call("POST /cameras/:id/move", "mast", { pan: 1, tilt: 0 });
    expect(drivers.get("mast")!.commands.at(-1)).toBe("vel");
    expect(
      (await call("POST /cameras/:id/move", "mast", { pan: 5 })).status,
    ).toBe(400);
    const result = await call("POST /cameras/:id/calibrate-offset", "mast", {
      position: { latitude: 40.6, longitude: 0.62 },
    });
    expect(result.body).toHaveProperty("panZero");
    expect(
      (await call("POST /cameras/:id/calibrate-offset", "mast", {})).status,
    ).toBe(400);
    await call("POST /cameras/:id/stop", "mast");
  });

  it("passes the snapshot through", async () => {
    const { call } = setup();
    const out = await call("GET /cameras/:id/snapshot", "mast");
    expect(out.type).toBe("image/jpeg");
    expect(Buffer.isBuffer(out.body)).toBe(true);
  });
});

describe("picture routes", () => {
  it("takes pictures with write access and lets read-only users look", async () => {
    const { access } = setup();
    expect(access.get("POST /cameras/:id/pictures")).toBe("readwrite");
    expect(access.get("POST /track-all")).toBe("readwrite");
    expect(access.get("POST /cameras/:id/panorama")).toBe("readwrite");
    expect(access.get("GET /pictures")).toBe("readonly");
    expect(access.get("GET /pictures/:date/:name")).toBe("readonly");
    expect(access.get("POST /pictures/:date/:name/keep")).toBe("readwrite");
    expect(access.get("POST /pictures/:date/:name/delete")).toBe("readwrite");
  });

  it("lists, plays and deletes videos, reading for everyone and deleting with write access", async () => {
    const { access, call } = setup();
    expect(access.get("GET /videos")).toBe("readonly");
    expect(access.get("GET /videos/:date/:name")).toBe("readonly");
    expect(access.get("POST /videos/:date/:name/delete")).toBe("readwrite");
    // Nowhere to keep video: an empty list, and nothing to find.
    expect((await call("GET /videos")).body).toEqual([]);
    const gone = await call("GET /videos/:date/:name", undefined, undefined, {
      date: "2026-12-01",
      name: "100000-mast-000.mp4",
    });
    expect(gone.status).toBe(404);
    const none = await call(
      "POST /videos/:date/:name/delete",
      undefined,
      {},
      {
        date: "2026-12-01",
        name: "100000-mast",
      },
    );
    expect(none.status).toBe(404);
  });

  it("says so when there is nowhere to keep pictures", async () => {
    const { call } = setup();
    expect((await call("POST /cameras/:id/pictures", "mast")).status).toBe(409);
    expect((await call("POST /cameras/:id/panorama", "mast")).status).toBe(409);
    expect((await call("GET /pictures")).body).toEqual([]);
  });
});

describe("view routes", () => {
  it("lets read-write users look and go, and only administrators change them", () => {
    const { access } = setup();
    expect(access.get("GET /cameras/:id/views")).toBe("readonly");
    expect(access.get("POST /cameras/:id/views/:name/go")).toBe("readwrite");
    expect(access.get("POST /cameras/:id/views")).toBe("admin");
    expect(access.get("POST /cameras/:id/views/:name/delete")).toBe("admin");
  });

  it("saves, lists, goes to and deletes a view", async () => {
    const { call } = setup();
    expect(
      (await call("POST /cameras/:id/views", "mast", { name: "Dock" })).status,
    ).toBe(200);
    const list = (await call("GET /cameras/:id/views", "mast")).body as {
      saved: unknown[];
    };
    expect(list.saved).toEqual([{ name: "Dock" }]);
    const go = await call(
      "POST /cameras/:id/views/:name/go",
      "mast",
      {},
      {
        name: "Dock",
      },
    );
    expect(go.status).toBe(200);
    const gone = await call(
      "POST /cameras/:id/views/:name/delete",
      "mast",
      {},
      {
        name: "Dock",
      },
    );
    expect(gone.status).toBe(200);
    const again = await call(
      "POST /cameras/:id/views/:name/delete",
      "mast",
      {},
      {
        name: "Dock",
      },
    );
    expect(again.status).toBe(404);
  });

  it("answers a bad name with 400 and an unknown view with 404", async () => {
    const { call } = setup();
    expect(
      (await call("POST /cameras/:id/views", "mast", { name: "Ahead" })).status,
    ).toBe(400);
    expect((await call("POST /cameras/:id/views", "mast", {})).status).toBe(
      400,
    );
    expect(
      (
        await call(
          "POST /cameras/:id/views/:name/go",
          "mast",
          {},
          {
            name: "nowhere",
          },
        )
      ).status,
    ).toBe(404);
  });
});

describe("in-view route", () => {
  it("lets read-only users see what the camera looks at", async () => {
    const { call, access, drivers } = setup();
    expect(access.get("GET /cameras/:id/in-view")).toBe("readonly");
    drivers.get("mast")!.current = { pan: 90, tilt: 0, zoom: 1, moving: false };
    const out = await call("GET /cameras/:id/in-view", "mast");
    expect(out.status).toBe(200);
    expect((out.body as { items: unknown[] }).items).toHaveLength(1);
  });
});

describe("lookout routes", () => {
  it("are for read-write users", () => {
    const { access } = setup();
    expect(access.get("POST /cameras/:id/lookout")).toBe("readwrite");
    expect(access.get("POST /cameras/:id/lookout/next")).toBe("readwrite");
  });

  it("switch the round on and off, and answer 400 for anything else", async () => {
    const { call } = setup();
    const on = await call("POST /cameras/:id/lookout", "mast", {
      enabled: true,
    });
    expect(on.status).toBe(200);
    expect((on.body as { lookout?: boolean }).lookout).toBe(true);
    const off = await call("POST /cameras/:id/lookout", "mast", {
      enabled: false,
    });
    expect((off.body as { lookout?: boolean }).lookout).toBeUndefined();
    expect(
      (await call("POST /cameras/:id/lookout", "mast", { enabled: "yes" }))
        .status,
    ).toBe(400);
    expect(
      (await call("POST /cameras/:id/lookout/next", "mast", {})).status,
    ).toBe(409);
  });
});

describe("loudhailer routes", () => {
  it("list for everyone, and play and stop for read-write users", () => {
    const { access } = setup();
    expect(access.get("GET /cameras/:id/loudhailer")).toBe("readonly");
    expect(access.get("POST /cameras/:id/speak")).toBe("readwrite");
    expect(access.get("POST /cameras/:id/speak/stop")).toBe("readwrite");
  });

  it("list the phrases, and answer 400, 404 and 409 where they should", async () => {
    const { call } = setup();
    const list = await call("GET /cameras/:id/loudhailer", "mast");
    expect(list.status).toBe(200);
    expect(
      (list.body as { phrases: unknown[] }).phrases.length,
    ).toBeGreaterThan(0);
    expect(
      (await call("POST /cameras/:id/speak", "mast", { phrase: 3 })).status,
    ).toBe(400);
    expect(
      (await call("POST /cameras/:id/speak", "mast", { phrase: "nope" }))
        .status,
    ).toBe(404);
    // The camera in the test setup has not been allowed to speak.
    expect(
      (await call("POST /cameras/:id/speak", "mast", { phrase: "first" }))
        .status,
    ).toBe(409);
    expect(
      (await call("POST /cameras/:id/speak/stop", "mast", {})).status,
    ).toBe(200);
  });
});

describe("man-overboard routes", () => {
  it("are for read-write users", () => {
    const { access } = setup();
    expect(access.get("POST /cameras/:id/mob/resume")).toBe("readwrite");
    expect(access.get("POST /cameras/:id/light")).toBe("readwrite");
  });

  it("answer 409 without an alarm and 400 for a bad light request", async () => {
    const { call } = setup();
    expect(
      (await call("POST /cameras/:id/mob/resume", "mast", {})).status,
    ).toBe(409);
    expect(
      (await call("POST /cameras/:id/light", "mast", { on: "yes" })).status,
    ).toBe(400);
    expect(
      (await call("POST /cameras/:id/light", "mast", { on: true })).status,
    ).toBe(409);
  });
});

describe("track with all cameras", () => {
  it("rejects a malformed target and answers with one result per camera", async () => {
    const { call } = setup();
    expect((await call("POST /track-all", undefined, {})).status).toBe(400);
    const out = await call("POST /track-all", undefined, {
      target: { kind: "ais", id: "urn:mrn:imo:mmsi:244060000" },
    });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({
      results: [{ id: "mast" }, { id: "stern" }],
    });
  });
});
