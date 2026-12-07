export function destination(
  from: { latitude: number; longitude: number },
  bearing: number,
  metres: number,
): [number, number];
export function overlayData(
  cameras: unknown[],
  own: { latitude: number; longitude: number } | undefined,
): {
  type: "FeatureCollection";
  features: {
    id: string;
    properties: { kind: string; name: string };
    geometry: { type: string; coordinates: unknown };
  }[];
};
export function targetFromSelection(selection: unknown): unknown;
