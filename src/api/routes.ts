import { CameraError } from "../camera/driver.js";
import type { SessionManager } from "../tracker/session-manager.js";
import { parseTrackRequest } from "./requests.js";

// REST routes under /plugins/signalk-camera-tracker/ (SPEC.md §6.1). Reading is
// open to read-only users and control to read-write users where the server
// supports access levels; older servers keep these routes admin-only.

interface Request {
  params: Record<string, string>;
  body?: unknown;
}

interface Response {
  status(code: number): Response;
  json(value: unknown): void;
  set(name: string, value: string): Response;
  send(value: unknown): void;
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
        const camera = e instanceof CameraError;
        res.status(camera ? 502 : 500).json({
          message: camera ? e.message : "unexpected error",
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
}
