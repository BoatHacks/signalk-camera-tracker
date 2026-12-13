import { readFile } from "node:fs/promises";
import { CameraError } from "../camera/driver.js";
import { isRecord } from "../signalk.js";
import {
  NotFoundError,
  UnavailableError,
  type SessionManager,
} from "../tracker/session-manager.js";
import { ViewError } from "../views/store.js";
import { parseTrackRequest } from "./requests.js";

// REST routes under /plugins/signalk-camera-tracker/ (SPEC.md §6.1). Reading is
// open to read-only users and control to read-write users where the server
// supports access levels; older servers keep these routes admin-only.

interface Request {
  params: Record<string, string>;
  query?: Record<string, unknown>;
  body?: unknown;
}

interface Response {
  status(code: number): Response;
  json(value: unknown): void;
  set(name: string, value: string): Response;
  send(value: unknown): void;
  /** Sends a file, answering requests for part of it. */
  sendFile(path: string): void;
}

type Handler = (req: Request, res: Response) => unknown;

export interface Router {
  get(path: string, handler: Handler): unknown;
  post(path: string, handler: Handler): unknown;
}

export interface AccessRouter extends Router {
  access?(level: "readonly" | "readwrite"): Router;
}

type CameraHandler = (
  manager: SessionManager,
  id: string,
  req: Request,
  res: Response,
) => unknown;

export function registerRoutes(
  router: AccessRouter,
  manager: () => SessionManager | undefined,
): void {
  const read = router.access?.("readonly") ?? router;
  const write = router.access?.("readwrite") ?? router;

  const running =
    (handler: (m: SessionManager, req: Request, res: Response) => unknown) =>
    async (req: Request, res: Response) => {
      const m = manager();
      if (!m) {
        res.status(503).json({ message: "plugin is not running" });
        return;
      }
      try {
        await handler(m, req, res);
      } catch (e) {
        const status =
          e instanceof CameraError
            ? 502
            : e instanceof NotFoundError
              ? 404
              : e instanceof UnavailableError
                ? 409
                : e instanceof ViewError
                  ? 400
                  : 500;
        res.status(status).json({
          message: status === 500 ? "unexpected error" : (e as Error).message,
        });
      }
    };

  const forCamera = (handler: CameraHandler) =>
    running((m, req, res) => {
      const id = req.params.id ?? "";
      if (!m.has(id)) {
        res.status(404).json({ message: "no such camera" });
        return;
      }
      return handler(m, id, req, res);
    });

  read.get(
    "/cameras",
    running((m, _req, res) => res.json(m.cameras())),
  );
  /** `<date>/<name>` of the picture a request is about. */
  const picture = (req: Request) =>
    `${req.params.date ?? ""}/${req.params.name ?? ""}`;
  const found = (res: Response, ok: boolean) => {
    if (ok) res.json({});
    else res.status(404).json({ message: "no such picture" });
  };

  write.post(
    "/cameras/:id/pictures",
    forCamera(async (m, id, _req, res) =>
      res.json({ id: await m.takePicture(id) }),
    ),
  );
  write.post(
    "/cameras/:id/panorama",
    forCamera((m, id, _req, res) => {
      m.panoramaNow(id);
      res.json(m.session(id));
    }),
  );
  read.get(
    "/pictures",
    running(async (m, req, res) => {
      const before = req.query?.before;
      res.json(
        (await m.pictures?.list(
          typeof before === "string" ? before : undefined,
        )) ?? [],
      );
    }),
  );
  read.get(
    "/pictures/:date/:name",
    running(async (m, req, res) => {
      const file = await m.pictures?.file(picture(req));
      if (!file) return found(res, false);
      res
        .set("Content-Type", "image/jpeg")
        .set("Content-Disposition", `inline; filename="${req.params.name}"`)
        .send(await readFile(file));
    }),
  );
  write.post(
    "/pictures/:date/:name/keep",
    running(async (m, req, res) => {
      const keep = isRecord(req.body) && req.body.keep === true;
      found(res, (await m.pictures?.keep(picture(req), keep)) === true);
    }),
  );
  write.post(
    "/pictures/:date/:name/delete",
    running(async (m, req, res) => {
      found(res, (await m.pictures?.remove(picture(req))) === true);
    }),
  );
  read.get(
    "/videos",
    running(async (m, req, res) => {
      const before = req.query?.before;
      res.json(
        (await m.video?.list(
          typeof before === "string" ? before : undefined,
        )) ?? [],
      );
    }),
  );
  read.get(
    "/videos/:date/:name",
    running(async (m, req, res) => {
      const file = await m.video?.file(picture(req));
      if (!file) return found(res, false);
      res.sendFile(file);
    }),
  );
  write.post(
    "/videos/:date/:name/delete",
    running(async (m, req, res) => {
      found(res, (await m.video?.remove(picture(req))) === true);
    }),
  );
  read.get(
    "/targets",
    running((m, _req, res) => res.json(m.candidates())),
  );
  read.get(
    "/cameras/:id/session",
    forCamera((m, id, _req, res) => res.json(m.session(id))),
  );
  read.get(
    "/cameras/:id/snapshot",
    forCamera(async (m, id, _req, res) => {
      const image = await m.snapshot(id);
      res.set("Content-Type", image.contentType).send(image.data);
    }),
  );
  write.post(
    "/cameras/:id/track",
    forCamera(async (m, id, req, res) => {
      const request = parseTrackRequest(req.body);
      if (!request.ok) {
        res.status(400).json({ message: request.message });
        return;
      }
      await m.track(id, request.ref, request.zoom);
      res.json(m.session(id));
    }),
  );
  write.post(
    "/track-all",
    running(async (m, req, res) => {
      const request = parseTrackRequest(req.body);
      if (!request.ok) {
        res.status(400).json({ message: request.message });
        return;
      }
      res.json({ results: await m.trackAll(request.ref, request.zoom) });
    }),
  );
  write.post(
    "/cameras/:id/follow-closest",
    forCamera(async (m, id, req, res) => {
      const enabled = isRecord(req.body) ? req.body.enabled : undefined;
      if (typeof enabled !== "boolean") {
        res.status(400).json({ message: "enabled must be true or false" });
        return;
      }
      await m.setFollowClosest(id, enabled);
      res.json(m.session(id));
    }),
  );
  read.get(
    "/cameras/:id/loudhailer",
    forCamera(async (m, id, _req, res) => res.json(await m.loudhailer(id))),
  );
  write.post(
    "/cameras/:id/speak",
    forCamera(async (m, id, req, res) => {
      const phrase = isRecord(req.body) ? req.body.phrase : undefined;
      if (typeof phrase !== "string") {
        res.status(400).json({ message: "phrase must be a phrase id" });
        return;
      }
      await m.speak(id, phrase);
      res.json(await m.loudhailer(id));
    }),
  );
  write.post(
    "/cameras/:id/speak/stop",
    forCamera(async (m, id, _req, res) => {
      await m.stopSpeaking(id);
      res.json(await m.loudhailer(id));
    }),
  );
  write.post(
    "/cameras/:id/mob/resume",
    forCamera(async (m, id, _req, res) => {
      await m.resumeMob(id);
      res.json(m.session(id));
    }),
  );
  write.post(
    "/cameras/:id/light",
    forCamera(async (m, id, req, res) => {
      const on = isRecord(req.body) ? req.body.on : undefined;
      if (typeof on !== "boolean") {
        res.status(400).json({ message: "on must be true or false" });
        return;
      }
      await m.setLight(id, on);
      res.json(m.session(id));
    }),
  );
  write.post(
    "/cameras/:id/lookout",
    forCamera(async (m, id, req, res) => {
      const enabled = isRecord(req.body) ? req.body.enabled : undefined;
      if (typeof enabled !== "boolean") {
        res.status(400).json({ message: "enabled must be true or false" });
        return;
      }
      await m.setLookout(id, enabled);
      res.json(m.session(id));
    }),
  );
  write.post(
    "/cameras/:id/lookout/next",
    forCamera(async (m, id, _req, res) => {
      await m.lookoutNext(id);
      res.json(m.session(id));
    }),
  );
  write.post(
    "/cameras/:id/stop",
    forCamera(async (m, id, _req, res) => {
      await m.stop(id);
      res.json(m.session(id));
    }),
  );
  write.post(
    "/cameras/:id/home",
    forCamera(async (m, id, _req, res) => {
      await m.home(id);
      res.json(m.session(id));
    }),
  );
  write.post(
    "/cameras/:id/move",
    forCamera(async (m, id, req, res) => {
      const body = isRecord(req.body) ? req.body : {};
      const { pan, tilt } = body;
      const ok = (v: unknown): v is number =>
        typeof v === "number" && Math.abs(v) <= 1;
      if (!ok(pan) || !ok(tilt)) {
        res.status(400).json({ message: "pan and tilt must be -1..1" });
        return;
      }
      await m.jog(id, { pan, tilt });
      res.json(m.session(id));
    }),
  );
  read.get(
    "/cameras/:id/in-view",
    forCamera(async (m, id, _req, res) => res.json(await m.inView(id))),
  );
  read.get(
    "/cameras/:id/views",
    forCamera(async (m, id, _req, res) => res.json(await m.views(id))),
  );
  write.post(
    "/cameras/:id/views/:name/go",
    forCamera(async (m, id, req, res) => {
      await m.goToView(id, req.params.name ?? "");
      res.json(m.session(id));
    }),
  );
  // Saving and deleting change what is stored, so no access level: admin only.
  router.post(
    "/cameras/:id/views",
    forCamera(async (m, id, req, res) => {
      const name = isRecord(req.body) ? req.body.name : undefined;
      if (typeof name !== "string") {
        res.status(400).json({ message: "name is required" });
        return;
      }
      await m.saveView(id, name);
      res.json(await m.views(id));
    }),
  );
  router.post(
    "/cameras/:id/views/:name/delete",
    forCamera(async (m, id, req, res) => {
      if (!m.removeView(id, req.params.name ?? "")) {
        res.status(404).json({ message: "no such view" });
        return;
      }
      res.json(await m.views(id));
    }),
  );
  read.get(
    "/cameras/:id/zoom",
    forCamera(async (m, id, _req, res) => res.json(await m.zoomInfo(id))),
  );
  write.post(
    "/cameras/:id/zoom",
    forCamera(async (m, id, req, res) => {
      const zoom = isRecord(req.body) ? req.body.zoom : undefined;
      const fraction = typeof zoom === "number" && zoom >= 0 && zoom <= 1;
      if (!fraction && zoom !== "auto") {
        res
          .status(400)
          .json({ message: 'zoom must be "auto" or a number from 0 to 1' });
        return;
      }
      await m.setZoom(id, fraction ? zoom : undefined);
      res.json(m.session(id));
    }),
  );
  // Takes the camera away for a minute, so no access level: admin only.
  router.post(
    "/cameras/:id/recalibrate",
    forCamera(async (m, id, _req, res) => {
      await m.recalibrate(id);
      res.json(m.session(id));
    }),
  );
  // Changes the stored mounting, so no access level: admin only.
  router.post(
    "/cameras/:id/calibrate-offset",
    forCamera(async (m, id, req, res) => {
      const body = isRecord(req.body) ? req.body : {};
      const request = parseTrackRequest({
        target: { kind: "position", position: body.position },
      });
      if (!request.ok || request.ref.kind !== "position") {
        res.status(400).json({ message: "position is missing or not valid" });
        return;
      }
      const mark = {
        latitude: request.ref.lat,
        longitude: request.ref.lon,
      };
      res.json(await m.calibrate(id, mark, body.apply === true));
    }),
  );
}
