export interface BusPort {
  post(envelope: unknown): void;
  listen(handler: (data: unknown) => void): void;
}
export function connect(port?: BusPort): Promise<{
  context: { kind?: string; invocation?: unknown };
  has(capability: string): boolean;
  call(method: string, params?: unknown): Promise<unknown>;
  on(name: string, handler: (params: unknown) => void): Promise<void>;
}>;
