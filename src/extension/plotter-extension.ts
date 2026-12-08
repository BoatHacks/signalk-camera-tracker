// The Freeboard-SK plotter extension (ARCHITECTURE.md §2.7), following the
// Plotter Extensions API, version 1. The pages are served with the webapp.

export const EXTENSION_ID = "signalk-camera-tracker";
const ASSETS = `/${EXTENSION_ID}/plotter`;

const only = (kind: string) => ["==", ["get", "kind"], kind];

const STYLE = {
  version: 8,
  sources: {
    aim: {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    },
  },
  layers: [
    {
      id: "fov",
      type: "fill",
      source: "aim",
      filter: only("fov"),
      paint: { "fill-color": "#ff9500", "fill-opacity": 0.2 },
    },
    {
      id: "line",
      type: "line",
      source: "aim",
      filter: only("line"),
      paint: { "line-color": "#ff9500", "line-width": 2 },
    },
    {
      id: "target",
      type: "circle",
      source: "aim",
      filter: only("target"),
      paint: {
        "circle-radius": 9,
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-color": "#ff9500",
        "circle-stroke-width": 3,
      },
    },
  ],
};

export function buildManifest(version: string) {
  const open = { type: "openPanel", panel: "tracker" };
  return {
    name: "Camera Tracker",
    description: "Point the boat's cameras at vessels and places on the chart.",
    version,
    apiVersion: "1",
    requires: ["panels.iframe"],
    optional: ["buttons", "actions", "background.iframe", "overlays.data"],
    panels: [
      {
        id: "tracker",
        title: "Camera Tracker",
        type: "iframe",
        // The webapp itself: at the panel's width it takes its phone layout.
        url: `/${EXTENSION_ID}/index.html?panel`,
      },
    ],
    buttons: [
      {
        id: "tracker",
        title: "Camera Tracker",
        slot: "mapToolbar",
        icon: "videocam",
        action: { type: "togglePanel", panel: "tracker" },
      },
    ],
    actions: [
      {
        id: "point-camera",
        title: "Point camera here",
        icon: "videocam",
        targets: [{ kind: "vessel", self: false }, "position"],
        action: open,
      },
    ],
    background: [
      { id: "overlay", type: "iframe", url: `${ASSETS}/runtime.html` },
    ],
    overlays: [
      {
        id: "camera-aim",
        title: "Camera aim",
        type: "data",
        band: "aboveResources",
        visible: true,
        style: STYLE,
      },
    ],
  };
}

export interface ResourceProviderHost {
  registerResourceProvider?(provider: {
    type: string;
    methods: {
      listResources(query: object): Promise<Record<string, unknown>>;
      getResource(id: string): Promise<object>;
      setResource(id: string, value: object): Promise<void>;
      deleteResource(id: string): Promise<void>;
    };
  }): void;
}

const readOnly = () =>
  Promise.reject(new Error("plotterExtensions are read-only"));

export function registerPlotterExtension(
  app: ResourceProviderHost,
  version: string,
  running: () => boolean,
): void {
  const manifest = buildManifest(version);
  app.registerResourceProvider?.({
    type: "plotterExtensions",
    methods: {
      listResources: () =>
        Promise.resolve(running() ? { [EXTENSION_ID]: manifest } : {}),
      getResource: (id) =>
        running() && id === EXTENSION_ID
          ? Promise.resolve(manifest)
          : Promise.reject(new Error("not found")),
      setResource: readOnly,
      deleteResource: readOnly,
    },
  });
}
