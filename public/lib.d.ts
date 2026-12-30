type Position = { latitude: number; longitude: number };
export const API: string;
export function parseFormula(
  formula: string,
): ((value: number) => number) | undefined;
export function formatRange(
  metres: number,
  units?: { formula?: string; symbol?: string },
): string;
export function formatBearing(radians: number): string;
export function formatAge(ms: number): string;
export function formatClock(ms: number, offset?: unknown): string;
export function formatDate(ms: number, offset?: unknown): string;
export function backoffDelay(attempt: number, random: number): number;
export function themeFor(state?: string): string;
export function jogVector(
  direction: "left" | "right" | "up" | "down",
  speed: number,
  panSign?: number,
): { pan: number; tilt: number };
export function parseLatLon(lat: string, lon: string): Position | undefined;
export function positionTarget(
  position: Position,
  name?: string,
): { kind: "position"; position: Position; name?: string };
export function waypointList(
  resources: unknown,
): { name: string; latitude: number; longitude: number }[];
export function updateList<T>(
  list: Element,
  items: T[],
  keyOf: (item: T) => string,
  create: (item: T) => HTMLElement,
  update: (node: HTMLElement, item: T) => void,
): void;
export function loadWaypoints(): Promise<
  { name: string; latitude: number; longitude: number }[]
>;
export function selfValue(path: string): Promise<unknown>;
export function applyMode(root: HTMLElement): Promise<void>;
export function invertedByHost(win: Window): boolean;
export function api(path: string, body?: unknown): Promise<unknown>;
export function captionShowsState(session: {
  state: string;
  captioned?: boolean;
  recalibrating?: boolean;
}): boolean;
export function stateText(session: {
  state: string;
  error?: string;
  attitude?: string;
  collisionAlert?: boolean;
  panorama?: boolean;
  recording?: boolean;
}): string;
export function isReadOnly(login?: unknown): boolean;
export function loginStatus(): Promise<unknown>;
export function formatSpeed(metresPerSecond: number, units?: unknown): string;
export function zoomTicks(
  min: number,
  max: number,
): { value: number; at: number; label: string }[];
