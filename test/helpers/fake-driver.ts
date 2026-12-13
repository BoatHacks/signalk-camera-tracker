import { tinyJpeg } from "./jpeg.js";
import {
  CameraError,
  type Caption,
  type CaptionMemo,
  type CameraCaps,
  type CameraDriver,
  type CameraPose,
} from "../../src/camera/driver.js";

/** A scriptable in-memory camera. Moves complete instantly unless `moving` is set. */
export class FakeDriver implements CameraDriver {
  commands: string[] = [];
  absolute: { pan: number; tilt: number; zoom?: number }[] = [];
  current: CameraPose = { pan: 0, tilt: 0, zoom: 1, moving: false };
  failNext: CameraError | undefined;
  /** Fail only the next moveAbsolute. */
  failMove: CameraError | undefined;
  hang: Promise<void> | undefined;
  /** Keeps moveAbsolute pending after the command was sent (a blocking camera). */
  moveHang: Promise<void> | undefined;
  /** Reject the pending moveAbsolute with this once `moveHang` resolves. */
  moveHangError: CameraError | undefined;
  capsValue: CameraCaps = {
    limits: {
      panMin: 0,
      panMax: 355,
      tiltMin: -15,
      tiltMax: 90,
      zoomMin: 1,
      zoomMax: 3.95,
      hfovWide: 60,
    },
    feedback: "true",
    presets: true,
    presetMax: 300,
    maxPanSpeed: 30,
    maxTiltSpeed: 20,
    snapshot: true,
  };
  /** Resolves a pending restart. */
  finishRestart: () => void = () => {};
  restartPtz() {
    this.commands.push("restart");
    return new Promise<void>((resolve) => {
      this.finishRestart = resolve;
    });
  }
  /** What was written onto the picture; undefined = cleared. */
  captions: (Caption | undefined)[] = [];
  memos: CaptionMemo[] = [];
  captionError: Error | undefined;
  captionPrepare() {
    return Promise.resolve({ before: "mast" });
  }
  caption(content: Caption | undefined, memo: CaptionMemo) {
    if (this.captionError) return Promise.reject(this.captionError);
    this.captions.push(content);
    this.memos.push(memo);
    return Promise.resolve(memo);
  }
  /** Where the stream is, login included, as a Dahua driver says it. */
  streamAddress: string | undefined = "rtsp://admin:hunter2@10.0.0.9:554/video";
  streamUrl() {
    return this.streamAddress;
  }
  lightModel = false;
  hasLight() {
    return Promise.resolve(this.lightModel);
  }
  light(on: boolean) {
    this.commands.push(on ? "light:on" : "light:off");
    return Promise.resolve();
  }
  speakerModel = false;
  hasSpeaker() {
    return Promise.resolve(this.speakerModel);
  }
  /** What was played: bytes of audio and the camera volume asked for. */
  spoken: { bytes: number; volume: number }[] = [];
  /** While set, playing goes on until this resolves (or the signal aborts). */
  speakGate: Promise<void> | undefined;
  async speak(
    audio: Buffer,
    options: { volume: number; signal?: AbortSignal },
  ) {
    this.spoken.push({ bytes: audio.length, volume: options.volume });
    this.commands.push(`speak:${audio.length}`);
    if (!this.speakGate) return;
    await new Promise<void>((resolve) => {
      options.signal?.addEventListener("abort", () => resolve());
      void this.speakGate!.then(resolve);
    });
  }
  sirenModel = false;
  hasSiren() {
    return Promise.resolve(this.sirenModel);
  }
  siren(on: boolean) {
    this.commands.push(on ? "siren:on" : "siren:off");
    return Promise.resolve();
  }
  /** When true, moveAbsolute leaves the pose unchanged (a camera that does not obey). */
  ignoreMoves = false;

  private async guard() {
    if (this.hang) await this.hang;
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = undefined;
      throw e;
    }
  }

  caps() {
    return Promise.resolve(this.capsValue);
  }
  async moveAbsolute(target: { pan: number; tilt: number; zoom?: number }) {
    await this.guard();
    if (this.failMove) {
      const e = this.failMove;
      this.failMove = undefined;
      throw e;
    }
    this.commands.push("abs");
    this.absolute.push(target);
    if (!this.ignoreMoves) {
      this.current = {
        pan: target.pan,
        tilt: target.tilt,
        zoom: target.zoom ?? this.current.zoom,
        moving: false,
      };
    }
    if (this.moveHang) {
      await this.moveHang;
      if (this.moveHangError) throw this.moveHangError;
    }
  }
  async moveVelocity() {
    await this.guard();
    this.commands.push("vel");
  }
  async stop() {
    this.commands.push("stop");
    await Promise.resolve();
  }
  async gotoPreset(token: string) {
    await this.guard();
    this.commands.push(`preset:${token}`);
  }
  async pose() {
    await this.guard();
    return { ...this.current };
  }
  snapshot() {
    return Promise.resolve({ contentType: "image/jpeg", data: tinyJpeg() });
  }
  info() {
    return Promise.resolve({
      make: "Fake",
      model: "F1",
      lens: { wideMm: 2.7, teleMm: 13.5, wideF: 1.6, teleF: 3 },
    });
  }
  close() {
    this.commands.push("close");
  }
}
