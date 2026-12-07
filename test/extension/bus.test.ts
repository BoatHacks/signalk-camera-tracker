import { afterEach, describe, expect, it } from "vitest";
import { HostConnection, messagePort } from "signalk-plotterext-bus/host";
import { connect, type BusPort } from "../../public/plotter/bus.js";

// The panel's bus client against the reference host implementation.

let channel: MessageChannel;
afterEach(() => {
  channel.port1.close();
  channel.port2.close();
});

async function pair(methods: Record<string, (params: unknown) => unknown>) {
  channel = new MessageChannel();
  const host = new HostConnection({
    port: messagePort(channel.port1),
    hostInfo: {
      host: "test",
      hostVersion: "1",
      apiVersion: "1",
      capabilities: ["overlays.data"],
    },
    context: { kind: "background", id: "overlay", instanceId: "i" },
    methods,
  });
  const port: BusPort = {
    post: (envelope) => channel.port2.postMessage(envelope),
    listen: (handler) => {
      channel.port2.addEventListener("message", (e) => handler(e.data));
      channel.port2.start();
    },
  };
  return { host, client: await connect(port) };
}

describe("plotter bus client", () => {
  it("shakes hands with the reference host and calls its methods", async () => {
    const calls: unknown[] = [];
    const { client } = await pair({
      "overlay.setData": (params) => {
        calls.push(params);
        return {};
      },
    });
    expect(client.context.kind).toBe("background");
    expect(client.has("overlays.data")).toBe(true);
    await client.call("overlay.setData", { overlayId: "camera-aim" });
    expect(calls).toEqual([{ overlayId: "camera-aim" }]);
    await expect(client.call("no.such")).rejects.toThrow();
  });

  it("receives events it subscribed to", async () => {
    const { host, client } = await pair({});
    const got = new Promise((resolve) => {
      void client
        .on("action.invoked", resolve)
        .then(() => host.publish("action.invoked", { actionId: "a" }));
    });
    expect(await got).toEqual({ actionId: "a" });
  });
});
