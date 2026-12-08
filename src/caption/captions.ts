import type { Caption, CameraDriver, CaptionMemo } from "../camera/driver.js";
import { isRecord } from "../signalk.js";

// Keeps each camera's picture caption in step with what it should say. What
// the driver needs to remove a caption is stored first, so a caption left on
// the picture by a crash is cleared at the next start.

/** Shortest time between two writes to a camera; clearing is immediate. */
const MIN_INTERVAL_MS = 2000;

export interface CaptionStore {
  load(): unknown;
  save(value: unknown): void;
}

interface State {
  driver: CameraDriver;
  memo?: CaptionMemo | undefined;
  /** A caption is on the picture. */
  visible?: boolean;
  /** What was last asked for, as text; "" = no caption. */
  wanted: string;
  writtenAt: number;
  queue: Promise<void>;
  reported?: string;
}

export class Captions {
  private readonly states = new Map<string, State>();

  constructor(
    cameras: { id: string; driver: CameraDriver }[],
    private readonly store?: CaptionStore,
    private readonly onProblem?: (cameraId: string, message: string) => void,
  ) {
    const saved = store?.load();
    for (const { id, driver } of cameras) {
      const memo = isRecord(saved) ? saved[id] : undefined;
      this.states.set(id, {
        driver,
        ...(isRecord(memo) && { memo: memo as CaptionMemo }),
        wanted: "",
        writtenAt: -Infinity,
        queue: Promise.resolve(),
      });
    }
  }

  /** Write `content` onto the camera's picture; undefined removes the caption. */
  show(id: string, content: Caption | undefined, now: number): void {
    const state = this.states.get(id);
    if (!state?.driver.caption) return;
    const wanted = content ? JSON.stringify(content) : "";
    if (wanted === state.wanted) return;
    if (content && now - state.writtenAt < MIN_INTERVAL_MS) return;
    state.wanted = wanted;
    state.writtenAt = now;
    this.enqueue(id, state, content);
  }

  /** Whether the camera's picture has a caption right now. */
  visible(id: string): boolean {
    return this.states.get(id)?.visible === true;
  }

  /** Remove captions left on a picture from before. */
  reset(): void {
    for (const [id, state] of this.states) {
      if (state.memo && !state.wanted) this.enqueue(id, state, undefined);
    }
  }

  dispose(): void {
    for (const [id, state] of this.states) {
      if (!state.wanted) continue;
      state.wanted = "";
      this.enqueue(id, state, undefined);
    }
  }

  private enqueue(
    id: string,
    state: State,
    content: Caption | undefined,
  ): void {
    state.queue = state.queue.then(() => this.write(id, state, content));
  }

  private async write(
    id: string,
    state: State,
    content: Caption | undefined,
  ): Promise<void> {
    const { driver } = state;
    try {
      if (!content && !state.memo) return;
      state.memo ??= (await driver.captionPrepare?.()) ?? {};
      this.remember(id, state.memo);
      const memo = await driver.caption!(content, state.memo);
      state.memo = content ? memo : undefined;
      this.remember(id, state.memo);
      state.visible = content !== undefined;
      delete state.reported;
    } catch (e) {
      state.visible = false;
      // Ask again next time.
      state.wanted = content ? "" : "?";
      const message = `caption: ${e instanceof Error ? e.message : "failed"}`;
      if (state.reported === message) return;
      state.reported = message;
      this.onProblem?.(id, message);
    }
  }

  private remember(id: string, memo: CaptionMemo | undefined): void {
    if (!this.store) return;
    const saved = this.store.load();
    const all: Record<string, unknown> = isRecord(saved) ? { ...saved } : {};
    if (memo) all[id] = memo;
    else delete all[id];
    this.store.save(all);
  }
}
