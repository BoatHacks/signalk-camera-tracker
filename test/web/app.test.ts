// @vitest-environment happy-dom
/// <reference lib="dom" />
import { captionShowsState } from "../../public/lib.js";
import { readFileSync } from "node:fs";
import { ensureLocalStorage } from "../helpers/storage.js";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Runs the real page and script against a stubbed server.

const posts: { path: string; body: unknown }[] = [];
const session = { cameraId: "mast", state: "idle", updatedAt: 0 };

let down = false;
let refused = false;

function reply(path: string, body: unknown): unknown {
  if (path.endsWith("environment/mode")) return { value: "night" };
  if (path === "/cameras") {
    return [
      {
        id: "mast",
        name: "Mast",
        canRecalibrate: true,
        mounting: { panSign: -1 },
        session,
      },
    ];
  }
  if (path.endsWith("/zoom") && body === undefined) {
    return { zoom: 2, min: 1, max: 3 };
  }
  if (path === "/targets") {
    return [
      {
        kind: "ais",
        id: "urn:mrn:imo:mmsi:244060000",
        label: "Sea <b>Wolf</b>",
        range: 1000,
        bearing: 1,
        ageMs: 2000,
      },
    ];
  }
  if (path.endsWith("calibrate-offset")) {
    const applied = (body as { apply: boolean }).apply;
    return { panZero: 12.34, tiltError: 0.2, range: 900, applied };
  }
  if (path.startsWith("/videos") && body === undefined) return videoList;
  if (path.startsWith("/pictures") && body === undefined) {
    return pictureList;
  }
  if (
    path === "/cameras/mast/views" ||
    (path.startsWith("/cameras/mast/views/") && path.endsWith("/delete"))
  ) {
    return {
      builtIn: [
        { id: "ahead", name: "Ahead", reachable: true },
        { id: "starboard", name: "Starboard", reachable: true },
        { id: "astern", name: "Astern", reachable: true },
        { id: "port", name: "Port", reachable: false },
      ],
      saved: [{ name: "Anchor <b>roller</b>" }],
    };
  }
  if (path === "/cameras/mast/loudhailer") return loudhailer;
  if (path === "/cameras/mast/in-view") {
    return {
      centre: { bearing: 1.57, depression: 0.1 },
      hfov: 60,
      vfov: 34,
      items: [
        {
          kind: "position",
          id: "waypoint:a",
          label: "Buoy <i>1</i>",
          range: 800,
          bearing: 1.4,
          x: 0.3,
          position: { lat: 40.6, lon: 0.6 },
        },
        {
          kind: "ais",
          id: "urn:mrn:imo:mmsi:244060000",
          label: "Sea Wolf",
          range: 1000,
          bearing: 1.57,
          x: 0.5,
        },
      ],
    };
  }
  if (path.endsWith("track")) return { ...session, state: "acquiring" };
  return session;
}

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const onePicture = [
  {
    id: "2026-12-08/120000-000-mast.jpg",
    keep: false,
    takenAt: "2026-12-08T12:00:00Z",
    reason: "button",
    target: "Sea <b>Wolf</b>",
  },
];
let pictureList: unknown[] = onePicture;
let videoList: unknown[] = [];

const loudhailer: { enabled: boolean; speaking?: string; phrases: unknown[] } =
  {
    enabled: true,
    phrases: [
      { id: "first", text: "First <b>phrase</b>." },
      { id: "second", text: "Second phrase." },
    ],
  };

const sent = (action: string) =>
  posts.filter((p) => p.path === `/cameras/mast/${action}`).map((p) => p.body);

beforeAll(async () => {
  ensureLocalStorage();
  const html = readFileSync("public/index.html", "utf8");
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/
    .exec(html)![1]!
    .replace(/<script[\s\S]*?<\/script>/g, "");
  vi.stubGlobal("fetch", (url: string, init?: { body?: string }) => {
    const path = url.replace("/plugins/signalk-camera-tracker", "");
    if (path === "/signalk/v2/api/resources/waypoints") {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            a: {
              name: "Buoy",
              feature: {
                geometry: { type: "Point", coordinates: [0.6, 40.6] },
              },
            },
          }),
      });
    }
    const body: unknown = init?.body ? JSON.parse(init.body) : undefined;
    if (body !== undefined) posts.push({ path, body });
    const failed = down && path.endsWith("/session");
    if (refused && body !== undefined) {
      return Promise.resolve({
        ok: false,
        status: 401,
        json: () => Promise.resolve({}),
      });
    }
    return Promise.resolve({
      ok: !failed,
      status: failed ? 503 : 200,
      json: () =>
        Promise.resolve(
          failed ? { message: "plugin is not running" } : reply(path, body),
        ),
    });
  });
  vi.stubGlobal(
    "Image",
    class {
      onload: () => void = () => {};
      onerror: () => void = () => {};
      private url = "";
      set src(value: string) {
        this.url = value;
        queueMicrotask(() => this.onload());
      }
      get src() {
        return this.url;
      }
    },
  );
  const script = "../../public/app.js";
  await import(script);
  await vi.waitFor(() =>
    expect(document.querySelector("#targets button")).not.toBeNull(),
  );
});

describe("webapp", () => {
  it("shows the camera, and target names as plain text", () => {
    expect(document.querySelector("main")!.hidden).toBe(false);
    expect(el("cameras").textContent).toBe("Mast");
    expect(el("targets").textContent).toContain("Sea <b>Wolf</b>");
    expect(el("targets").querySelector("b")).toBeNull();
  });

  it("lays the state over the picture", async () => {
    await vi.waitFor(() => expect(el("state").textContent).toBe("idle"));
    expect(el("state").parentElement!.contains(el("video"))).toBe(true);
  });

  it("leaves the state to the camera's caption, except when idle", () => {
    expect(captionShowsState({ state: "tracking", captioned: true })).toBe(
      true,
    );
    expect(captionShowsState({ state: "tracking" })).toBe(false);
    for (const state of ["idle", "error", "offline"]) {
      expect(captionShowsState({ state, captioned: true })).toBe(false);
    }
  });

  it("takes day or night from the boat and colours the state", async () => {
    await vi.waitFor(() =>
      expect(document.documentElement.dataset.mode).toBe("night"),
    );
    expect(el("view").className).toBe("panel theme-offline"); // idle
  });

  it("says so, in neutral, when the data stops coming", async () => {
    down = true;
    await vi.waitFor(() => expect(el("offline").hidden).toBe(false), {
      timeout: 3000,
    });
    expect(el("offline").textContent).toContain("plugin is not running");
    expect(el("state").textContent).toBe("-");
    down = false;
    await vi.waitFor(() => expect(el("offline").hidden).toBe(true), {
      timeout: 4000,
    });
  });

  it("tracks the chosen target with automatic zoom", async () => {
    document.querySelector<HTMLButtonElement>("#targets button")!.click();
    await vi.waitFor(() => expect(sent("track")).toHaveLength(1));
    expect(sent("track")[0]).toEqual({
      target: { kind: "ais", id: "urn:mrn:imo:mmsi:244060000" },
      zoom: "auto",
    });
  });

  it("tracks a waypoint", async () => {
    el("tab-waypoints").click();
    await vi.waitFor(() =>
      expect(el("waypoints").querySelector("button")).not.toBeNull(),
    );
    el("waypoints").querySelector("button")!.click();
    await vi.waitFor(() => expect(sent("track")).toHaveLength(2));
    expect(sent("track")[1]).toEqual({
      target: {
        kind: "position",
        position: { latitude: 40.6, longitude: 0.6 },
        name: "Buoy",
      },
      zoom: "auto",
    });
  });

  it("lists what is in view, from left to right, and tracks the one tapped", async () => {
    await vi.waitFor(() =>
      expect(el("inview").querySelectorAll("button")).toHaveLength(2),
    );
    const [buoy, ship] = Array.from(
      el("inview").querySelectorAll<HTMLButtonElement>("button"),
    );
    expect(buoy!.textContent).toContain("Buoy <i>1</i>");
    expect(el("inview").querySelector("i")).toBeNull();
    const before = sent("track").length;
    buoy!.click();
    await vi.waitFor(() => expect(sent("track")).toHaveLength(before + 1));
    expect(sent("track").at(-1)).toEqual({
      target: {
        kind: "position",
        position: { latitude: 40.6, longitude: 0.6 },
        name: "Buoy <i>1</i>",
      },
      zoom: "auto",
    });
    ship!.click();
    await vi.waitFor(() => expect(sent("track")).toHaveLength(before + 2));
    expect(sent("track").at(-1)).toEqual({
      target: { kind: "ais", id: "urn:mrn:imo:mmsi:244060000" },
      zoom: "auto",
    });
  });

  it("switches the lookout round, with a button for the next vessel while it runs", async () => {
    const box = el<HTMLInputElement>("lookout");
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    await vi.waitFor(() =>
      expect(sent("lookout")).toEqual([{ enabled: true }]),
    );
    expect(el("lookoutnext").hidden).toBe(true);
    Object.assign(session, { lookout: true });
    await vi.waitFor(() => expect(el("lookoutnext").hidden).toBe(false), {
      timeout: 3000,
    });
    expect(box.checked).toBe(true);
    el("lookoutnext").click();
    await vi.waitFor(() => expect(sent("lookout/next")).toEqual([{}]));
    delete (session as { lookout?: boolean }).lookout;
    await vi.waitFor(() => expect(el("lookoutnext").hidden).toBe(true), {
      timeout: 3000,
    });
    expect(box.checked).toBe(false);
  });

  it("has a tab of its own for the loudhailer, with a button for each phrase", async () => {
    await vi.waitFor(() => expect(el("tab-loudhailer").hidden).toBe(false));
    el("tab-loudhailer").click();
    expect(el("panel-loudhailer").hidden).toBe(false);
    expect(el("panel-manual").hidden).toBe(true);
    await vi.waitFor(() =>
      expect(document.querySelectorAll("#phrases button")).toHaveLength(2),
    );
    const first = document.querySelector<HTMLElement>("#phrases button")!;
    expect(first.textContent).toContain("First <b>phrase</b>.");
    expect(first.querySelector("b")).toBeNull();
    first.click();
    await vi.waitFor(() =>
      expect(sent("speak")).toEqual([{ phrase: "first" }]),
    );
  });

  it("offers to stop while a phrase is playing, and hides where it is off", async () => {
    loudhailer.speaking = "first";
    await vi.waitFor(() => expect(el("speakstop").hidden).toBe(false), {
      timeout: 3000,
    });
    el("speakstop").click();
    await vi.waitFor(() => expect(sent("speak/stop")).toEqual([{}]));
    delete loudhailer.speaking;
    loudhailer.enabled = false;
    // The tab goes, and the page moves on to another.
    await vi.waitFor(() => expect(el("tab-loudhailer").hidden).toBe(true), {
      timeout: 3000,
    });
    expect(el("panel-loudhailer").hidden).toBe(true);
    expect(el("panel-targets").hidden).toBe(false);
    loudhailer.enabled = true;
  });

  it("shows the alarm, a way back to it and the light during a man-overboard alarm", async () => {
    const live = session as Record<string, unknown>;
    expect(el("mobbar").hidden).toBe(true);
    Object.assign(live, { mob: true, lightable: true });
    await vi.waitFor(() => expect(el("mobbar").hidden).toBe(false), {
      timeout: 3000,
    });
    expect(el("mobbar").textContent).toMatch(/overboard/i);
    expect(el("mobresume").hidden).toBe(true);
    expect(el("light").hidden).toBe(false);
    expect(el("light").textContent).toBe("Light on");
    el("light").click();
    await vi.waitFor(() => expect(sent("light")).toEqual([{ on: true }]));
    Object.assign(live, { mob: undefined, mobPaused: true, lit: true });
    await vi.waitFor(() => expect(el("mobresume").hidden).toBe(false), {
      timeout: 3000,
    });
    expect(el("light").textContent).toBe("Light off");
    el("mobresume").click();
    await vi.waitFor(() => expect(sent("mob/resume")).toEqual([{}]));
    for (const key of ["mob", "mobPaused", "lit", "lightable"])
      delete live[key];
    await vi.waitFor(() => expect(el("mobbar").hidden).toBe(true), {
      timeout: 3000,
    });
  });

  it("shows one group of controls at a time", () => {
    const shown = () =>
      Array.from(document.querySelectorAll<HTMLElement>("[role=tabpanel]"))
        .filter((p) => !p.hidden)
        .map((p) => p.id);
    el("tab-manual").click();
    expect(shown()).toEqual(["panel-manual"]);
    expect(el("tab-manual").getAttribute("aria-selected")).toBe("true");
    expect(el("tab-targets").getAttribute("aria-selected")).toBe("false");
    el("tab-targets").click();
    expect(shown()).toEqual(["panel-targets"]);
  });

  it("offers a camera choice only when there are several", () => {
    expect(el("cameras").hidden).toBe(true);
  });

  it("can drop the picture, keeping the state, and remembers it", () => {
    el("showvideo").click();
    expect(el("videocard").hidden).toBe(true);
    expect(el("state").parentElement).toBe(el("view"));
    expect(window.localStorage.getItem("cameraTracker.video")).toBe("off");
    el("showvideo").click();
    expect(el("videocard").hidden).toBe(false);
    expect(el("state").parentElement!.contains(el("video"))).toBe(true);
  });

  it("shows the camera's zoom on a numbered scale", async () => {
    await vi.waitFor(() => expect(el("zoomvalue").textContent).toBe("2.0×"));
    expect(el("zoomticks").textContent).toBe("1×1.5×2×2.5×3×");
    expect(el<HTMLInputElement>("zoom").disabled).toBe(true);
  });

  it("zooms as the slider moves once automatic zoom is off", async () => {
    const box = el<HTMLInputElement>("autozoom");
    const slider = el<HTMLInputElement>("zoom");
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(sent("zoom")).toEqual([{ zoom: 0.5 }]));
    slider.value = "2.5";
    slider.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(sent("zoom").at(-1)).toEqual({ zoom: 0.75 }));
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    await vi.waitFor(() =>
      expect(sent("zoom").at(-1)).toEqual({ zoom: "auto" }),
    );
  });

  it("asks before recalibrating", async () => {
    const confirm = vi.fn(() => false);
    window.confirm = confirm;
    el("recalibrate").click();
    expect(sent("recalibrate")).toEqual([]);
    confirm.mockReturnValue(true);
    el("recalibrate").click();
    await vi.waitFor(() => expect(sent("recalibrate")).toEqual([{}]));
  });

  it("tracks with all cameras when asked to", async () => {
    // With one camera there is nothing to choose; the box still works.
    expect(el("allcameras-row").hidden).toBe(true);
    el<HTMLInputElement>("allcameras").checked = true;
    el("targets").querySelector("button")!.click();
    await vi.waitFor(() =>
      expect(posts.some((p) => p.path === "/track-all")).toBe(true),
    );
    el<HTMLInputElement>("allcameras").checked = false;
  });

  it("starts a panorama round", async () => {
    el("panorama").click();
    await vi.waitFor(() => expect(sent("panorama")).toEqual([{}]));
  });

  it("takes a picture and lists them, with keep and delete", async () => {
    el("shoot").click();
    await vi.waitFor(() => expect(sent("pictures")).toHaveLength(1));
    el("tab-pictures").click();
    await vi.waitFor(() =>
      expect(el("pictures").querySelector("img")).not.toBeNull(),
    );
    expect(el("pictures").textContent).toContain("button · Sea <b>Wolf</b>");
    const [keep, remove] = Array.from(
      el("pictures").querySelectorAll("button"),
    );
    keep!.click();
    await vi.waitFor(() =>
      expect(keep!.getAttribute("aria-pressed")).toBe("true"),
    );
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    remove!.click();
    await vi.waitFor(() =>
      expect(el("pictures").querySelector("img")).toBeNull(),
    );
  });

  it("lists the videos of alerts, with a download for each file and a delete", async () => {
    videoList = [
      {
        id: "2026-12-09/150000-mast",
        camera: "mast",
        start: "2026-12-09T15:00:00.000Z",
        end: "2026-12-09T15:26:00.000Z",
        level: "alarm",
        target: "vessels.244060000",
        cpa: 85.4,
        running: false,
        bytes: 52_428_800,
        files: [
          "2026-12-09/150000-mast-000.mp4",
          "2026-12-09/150000-mast-001.mp4",
          "2026-12-09/150000-mast-002.mp4",
        ],
      },
    ];
    el("tab-pictures").click();
    await vi.waitFor(() =>
      expect(el("videos").querySelector("li")).not.toBeNull(),
    );
    const text = el("videos").textContent;
    expect(text).toContain("mast · alarm · vessels.244060000 · CPA 85 m");
    expect(text).toContain("26 min · 50 MB");
    expect(el("videosheading").hidden).toBe(false);
    const links = Array.from(el("videos").querySelectorAll("a")).map((a) =>
      a.getAttribute("href"),
    );
    expect(links).toEqual([
      "/plugins/signalk-camera-tracker/videos/2026-12-09/150000-mast-000.mp4",
      "/plugins/signalk-camera-tracker/videos/2026-12-09/150000-mast-001.mp4",
      "/plugins/signalk-camera-tracker/videos/2026-12-09/150000-mast-002.mp4",
    ]);
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    el("videos").querySelector<HTMLButtonElement>("button")!.click();
    await vi.waitFor(() => expect(el("videos").querySelector("li")).toBeNull());
    expect(posts.at(-1)).toMatchObject({
      path: "/videos/2026-12-09/150000-mast/delete",
    });
    videoList = [];
  });

  it("groups the pictures by day, with a heading for each", async () => {
    pictureList = [
      {
        id: "2026-12-09/150000-000-mast.jpg",
        takenAt: "2026-12-09T15:00:00Z",
        reason: "passage interval",
      },
      {
        id: "2026-12-09/090000-000-mast.jpg",
        takenAt: "2026-12-09T09:00:00Z",
        reason: "passage vessel",
        target: "Sea Wolf",
      },
      {
        id: "2026-12-08/120000-000-mast.jpg",
        takenAt: "2026-12-08T12:00:00Z",
        reason: "button",
      },
    ];
    el("tab-targets").click();
    el("tab-pictures").click();
    await vi.waitFor(() =>
      expect(el("pictures").querySelectorAll("img")).toHaveLength(3),
    );
    const kinds = Array.from(el("pictures").children).map((c) =>
      c.classList.contains("day") ? "day" : "picture",
    );
    expect(kinds).toEqual(["day", "picture", "picture", "day", "picture"]);
    const days = Array.from(el("pictures").querySelectorAll(".day")).map(
      (d) => d.textContent,
    );
    expect(days[0]).not.toEqual(days[1]);
    expect(days[0]!.length).toBeGreaterThan(3);
    // Deleting the last picture of a day takes its heading with it.
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const remove = el("pictures").querySelectorAll("li:last-child button")[1]!;
    (remove as HTMLElement).click();
    await vi.waitFor(() =>
      expect(el("pictures").querySelectorAll(".day")).toHaveLength(1),
    );
    pictureList = onePicture;
  });

  it("offers the four directions and the saved views on the Manual tab", async () => {
    el("tab-manual").click();
    await vi.waitFor(() =>
      expect(el("views").querySelectorAll("button")).toHaveLength(5),
    );
    const buttons = Array.from(
      el("views").querySelectorAll<HTMLButtonElement>("button"),
    );
    // Names are put in as text, and a direction out of reach cannot be chosen.
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Ahead",
      "Starboard",
      "Astern",
      "Port",
      "Anchor <b>roller</b>",
    ]);
    expect(el("views").querySelector("b")).toBeNull();
    expect(buttons.map((b) => b.disabled)).toEqual([
      false,
      false,
      false,
      true,
      false,
    ]);
    buttons[1]!.click();
    await vi.waitFor(() => expect(sent("views/starboard/go")).toEqual([{}]));
    buttons[4]!.click();
    const saved = encodeURIComponent("Anchor <b>roller</b>");
    await vi.waitFor(() => expect(sent(`views/${saved}/go`)).toEqual([{}]));
  });

  it("saves a view under a name, and deletes one", async () => {
    el("tab-setup").click();
    await vi.waitFor(() =>
      expect(el("savedviews").querySelector("button")).not.toBeNull(),
    );
    expect(el("savedviews").textContent).toContain("Anchor <b>roller</b>");
    el<HTMLInputElement>("viewname").value = "  Dock ";
    el("saveview").click();
    await vi.waitFor(() => expect(sent("views")).toEqual([{ name: "Dock" }]));
    await vi.waitFor(() =>
      expect(el<HTMLInputElement>("viewname").value).toBe(""),
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    el("savedviews").querySelector("button")!.click();
    expect(confirm).toHaveBeenCalled();
    const saved = encodeURIComponent("Anchor <b>roller</b>");
    expect(sent(`views/${saved}/delete`)).toEqual([]);
    confirm.mockReturnValueOnce(true);
    el("savedviews").querySelector("button")!.click();
    await vi.waitFor(() => expect(sent(`views/${saved}/delete`)).toEqual([{}]));
  });

  it("stops and homes", async () => {
    el("stop").click();
    el("home").click();
    await vi.waitFor(() => expect(sent("home")).toHaveLength(1));
    expect(sent("stop")).toHaveLength(1);
  });

  it("moves while a pad button is held, then stops, honouring the pan direction", async () => {
    const left = document.querySelector('[data-jog="left"]')!;
    left.dispatchEvent(new Event("pointerdown"));
    left.dispatchEvent(new Event("pointerup"));
    left.dispatchEvent(new Event("pointerleave"));
    await vi.waitFor(() => expect(sent("move")).toHaveLength(2));
    expect(sent("move")).toEqual([
      { pan: 0.3, tilt: 0 },
      { pan: 0, tilt: 0 },
    ]);
  });

  it("checks a calibration before offering to apply it", async () => {
    const apply = el<HTMLButtonElement>("apply");
    expect(apply.disabled).toBe(true);
    el<HTMLInputElement>("marklat").value = "40.6";
    el<HTMLInputElement>("marklon").value = "0.62";
    el("check").click();
    await vi.waitFor(() => expect(apply.disabled).toBe(false));
    expect(el("calibration").textContent).toContain("12.3");
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    apply.click();
    expect(confirm).toHaveBeenCalled();
    await vi.waitFor(() => expect(apply.disabled).toBe(true));
    expect(el("calibration").textContent).toContain("Applied");
  });

  // Last: the page stays view-only afterwards.
  it("says why the controls go when a command is refused", async () => {
    expect(el("readonly").hidden).toBe(true);
    refused = true;
    el("stop").click();
    await vi.waitFor(() => expect(el("readonly").hidden).toBe(false));
    expect(document.body.classList.contains("readonly")).toBe(true);
  });
});
