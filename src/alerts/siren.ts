import type { CameraDriver } from "../camera/driver.js";

// One camera's siren. It is very loud, so every start has its own end, and
// switching it off is retried.

const OFF_RETRY_MS = 2000;
const OFF_ATTEMPTS = 5;

export class Siren {
  private timer: NodeJS.Timeout | undefined;
  private sounding = false;
  private known: boolean | undefined;
  /** Bumped by silence(): a sound() still waiting must not start. */
  private generation = 0;

  constructor(
    private readonly driver: CameraDriver,
    private readonly onProblem: (message: string) => void,
  ) {}

  private async supported(): Promise<boolean> {
    if (this.known !== undefined) return this.known;
    if (!this.driver.hasSiren || !this.driver.siren) {
      return (this.known = false);
    }
    try {
      return (this.known = await this.driver.hasSiren());
    } catch {
      return false; // not reachable now: ask again next time
    }
  }

  async sound(seconds: number): Promise<void> {
    const generation = this.generation;
    if (!(await this.supported())) {
      this.onProblem("no siren on this camera");
      return;
    }
    if (generation !== this.generation) return;
    clearTimeout(this.timer);
    this.sounding = true;
    // Set before the command: it may reach the camera and still time out.
    this.timer = setTimeout(() => void this.silence(), seconds * 1000);
    try {
      await this.driver.siren!(true);
    } catch {
      this.onProblem("the siren did not answer");
    }
  }

  async silence(): Promise<void> {
    this.generation += 1;
    if (!this.sounding) return;
    this.sounding = false;
    clearTimeout(this.timer);
    await this.off(1);
  }

  /** Switch off whatever an earlier run may have left on. */
  async reset(): Promise<void> {
    if (await this.supported()) await this.off(1);
  }

  private async off(attempt: number): Promise<void> {
    try {
      await this.driver.siren!(false);
    } catch {
      if (attempt >= OFF_ATTEMPTS) {
        this.onProblem("could not switch the siren off");
        return;
      }
      setTimeout(() => void this.off(attempt + 1), OFF_RETRY_MS);
    }
  }
}
