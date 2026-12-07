// A minimal extension-side client for the plotter extension bus ("plotterExt/1":
// JSON-RPC 2.0 over postMessage), as documented by signalk-plotterext-bus.

const BUS = "plotterExt/1";
const READY_INTERVAL_MS = 250;
const CALL_TIMEOUT_MS = 5000;

/** The default transport: this iframe's parent window, same origin. */
export function parentPort(self = window) {
  return {
    post: (envelope) => self.parent.postMessage(envelope, self.location.origin),
    listen: (handler) =>
      self.addEventListener("message", (e) => {
        if (e.source === self.parent && e.origin === self.location.origin) {
          handler(e.data);
        }
      }),
  };
}

/** Resolves with a client once the host has answered. */
export function connect(port = parentPort()) {
  const pending = new Map();
  const listeners = new Map();
  let next = 0;
  const send = (msg) =>
    port.post({ bus: BUS, msg: { jsonrpc: "2.0", ...msg } });

  function call(method, params) {
    const id = `ct-${++next}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, CALL_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      send({ id, method, params });
    });
  }

  return new Promise((resolve) => {
    const ready = () => send({ method: "bus.ready" });
    const repeat = setInterval(ready, READY_INTERVAL_MS);
    port.listen((data) => {
      if (!data || data.bus !== BUS) return;
      const msg = data.msg;
      if (msg.method === "bus.handshake") {
        clearInterval(repeat);
        const { capabilities = [], context = {} } = msg.params;
        resolve({
          context,
          has: (capability) => capabilities.includes(capability),
          call,
          /** Subscribe to host events by exact name. */
          async on(name, handler) {
            listeners.set(name, handler);
            await call("events.subscribe", { patterns: [name] });
          },
        });
      } else if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve: ok, reject, timer } = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(new Error(msg.error.message));
        else ok(msg.result);
      } else if (msg.id === undefined) {
        const listener = listeners.get(msg.method);
        if (listener) listener(msg.params);
      }
    });
    ready();
  });
}
