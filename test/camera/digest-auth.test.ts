import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DigestClient } from "../../src/camera/digest-auth.js";
import { CameraError } from "../../src/camera/driver.js";
import { startFakeDahua, type FakeDahua } from "../helpers/fake-dahua.js";

describe("DigestClient", () => {
  let fake: FakeDahua;
  beforeEach(async () => {
    fake = await startFakeDahua("tester", "s3cret");
  });
  afterEach(async () => {
    await fake.close();
  });

  const client = (password = "s3cret", timeoutMs = 2000) =>
    new DigestClient(`http://${fake.address}`, "tester", password, timeoutMs);

  it("answers a digest challenge and returns the body", async () => {
    const res = await client().request(
      "/cgi-bin/ptz.cgi?action=getStatus&channel=1",
    );
    expect(res.status).toBe(200);
    expect(res.body.toString()).toContain("status.Postion[0]");
    expect(fake.challenges()).toBe(1);
  });

  it("reuses the nonce for later requests instead of re-challenging", async () => {
    const c = client();
    await c.request("/cgi-bin/ptz.cgi?action=getStatus&channel=1");
    await c.request("/cgi-bin/ptz.cgi?action=getStatus&channel=1");
    await c.request("/cgi-bin/ptz.cgi?action=getStatus&channel=1");
    expect(fake.challenges()).toBe(1);
    expect(fake.requests).toHaveLength(3);
  });

  it("fails with an auth error on a wrong password", async () => {
    await expect(client("wrong").request("/x")).rejects.toMatchObject({
      name: "CameraError",
      code: "auth",
    });
  });

  it("fails with a timeout error when the camera is too slow", async () => {
    fake.delayNext(600);
    await expect(client("s3cret", 100).request("/x")).rejects.toMatchObject({
      code: "timeout",
    });
  });

  it("fails with a network error when nothing listens", async () => {
    const dead = new DigestClient("http://127.0.0.1:9", "u", "p", 500);
    await expect(dead.request("/x")).rejects.toBeInstanceOf(CameraError);
  });

  it("never puts the password in an error message", async () => {
    try {
      await client("hunter2").request("/x");
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("hunter2");
    }
  });
});
