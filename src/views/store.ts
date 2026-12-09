import { isRecord } from "../signalk.js";
import { DIRECTION_IDS } from "./geometry.js";

// Views saved by name: a pose of the camera in its own coordinates, so that
// they work on every backend and use no preset numbers.

export interface SavedView {
  name: string;
  pan: number;
  tilt: number;
  zoom: number;
}

export interface ViewFile {
  load(): unknown;
  save(value: unknown): void;
}

/** A name or a number of views that cannot be kept. */
export class ViewError extends Error {}

const MAX_NAME = 40;
const MAX_VIEWS = 20;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const isView = (v: unknown): v is SavedView =>
  isRecord(v) &&
  typeof v.name === "string" &&
  [v.pan, v.tilt, v.zoom].every((n) => typeof n === "number" && isFinite(n));

export class ViewStore {
  private readonly views = new Map<string, SavedView[]>();

  constructor(
    private readonly file: ViewFile | undefined,
    cameraIds: string[],
  ) {
    const saved = file?.load();
    for (const id of cameraIds) {
      const list = isRecord(saved) ? saved[id] : undefined;
      this.views.set(
        id,
        Array.isArray(list)
          ? list
              .filter(isView)
              .map(({ name, pan, tilt, zoom }) => ({ name, pan, tilt, zoom }))
          : [],
      );
    }
  }

  list(camera: string): SavedView[] {
    return (this.views.get(camera) ?? []).map((v) => ({ ...v }));
  }

  get(camera: string, name: string): SavedView | undefined {
    const found = this.views.get(camera)?.find((v) => same(v.name, name));
    return found && { ...found };
  }

  save(
    camera: string,
    name: string,
    pose: { pan: number; tilt: number; zoom: number },
  ): void {
    const list = this.views.get(camera);
    if (!list) throw new ViewError("no such camera");
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > MAX_NAME) {
      throw new ViewError(`a view's name is 1 to ${MAX_NAME} characters`);
    }
    if (DIRECTION_IDS.some((id) => same(id, trimmed))) {
      throw new ViewError(`"${trimmed}" is the name of a built-in view`);
    }
    const at = list.findIndex((v) => same(v.name, trimmed));
    if (at < 0 && list.length >= MAX_VIEWS) {
      throw new ViewError(`at most ${MAX_VIEWS} views per camera`);
    }
    const view = { name: trimmed, ...pose };
    if (at < 0) list.push(view);
    else list[at] = view;
    this.write();
  }

  remove(camera: string, name: string): boolean {
    const list = this.views.get(camera);
    const at = list ? list.findIndex((v) => same(v.name, name)) : -1;
    if (!list || at < 0) return false;
    list.splice(at, 1);
    this.write();
    return true;
  }

  private write(): void {
    this.file?.save(Object.fromEntries(this.views));
  }
}
