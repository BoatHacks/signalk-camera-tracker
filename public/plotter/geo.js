// What the chart overlay shows, as GeoJSON, and what a chart selection means.

const EARTH = 6371008.8;
const DEG = Math.PI / 180;
const MAX_CONE_METRES = 20_000;

/** [lon, lat] reached from a position on a bearing (radians) over a distance. */
export function destination({ latitude, longitude }, bearing, metres) {
  const d = metres / EARTH;
  const lat1 = latitude * DEG;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) +
      Math.cos(lat1) * Math.sin(d) * Math.cos(bearing),
  );
  const dLon = Math.atan2(
    Math.sin(bearing) * Math.sin(d) * Math.cos(lat1),
    Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
  );
  const lon = ((((longitude + dLon / DEG + 180) % 360) + 360) % 360) - 180;
  return [lon, lat2 / DEG];
}

/** The field-of-view wedge, the line to the target and the target, per camera. */
export function overlayData(cameras, own) {
  const features = [];
  for (const { id, session } of cameras) {
    const { aim, hfov, target } = session;
    if (!own || !aim || !target) continue;
    const from = [own.longitude, own.latitude];
    const to = [target.position.lon, target.position.lat];
    const bearing = aim.info.bearingTrue;
    const half = ((hfov ?? 60) / 2) * DEG;
    const radius = Math.min(MAX_CONE_METRES, aim.info.range * 1.2);
    const arc = [-1, -0.5, 0, 0.5, 1].map((f) =>
      destination(own, bearing + f * half, radius),
    );
    const feature = (kind, type, coordinates) => ({
      type: "Feature",
      id: `${id}-${kind}`,
      properties: { kind, name: target.label },
      geometry: { type, coordinates },
    });
    features.push(
      feature("fov", "Polygon", [[from, ...arc, from]]),
      feature("line", "LineString", [from, to]),
      feature("target", "Point", to),
    );
  }
  return { type: "FeatureCollection", features };
}

/** The track request target for something selected on the chart. */
export function targetFromSelection(selection) {
  if (!selection) return undefined;
  const { kind, context, position, featurePosition, self, name } = selection;
  if (kind === "vessel" && context && !self) {
    return { kind: "ais", id: context.replace(/^vessels\./, "") };
  }
  const [longitude, latitude] = featurePosition ?? position ?? [];
  if (kind === "vessel" || latitude === undefined) return undefined;
  return {
    kind: "position",
    position: { latitude, longitude },
    ...(name && { name }),
  };
}
