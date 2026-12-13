/**
 * Node 26 ships its own `localStorage` global, which is undefined unless Node
 * is started with a storage file, and it hides the one happy-dom provides.
 * Install a small in-memory one so the web tests behave the same on every Node.
 */
export function ensureLocalStorage(): void {
  if (window.localStorage !== undefined) return;
  const items = new Map<string, string>();
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
  };
  Object.defineProperty(window, "localStorage", {
    value: storage,
    configurable: true,
  });
}
