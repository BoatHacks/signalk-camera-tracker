import { describe, expect, it } from "vitest";
import { parseTrackRequest } from "../../src/api/requests.js";

describe("parseTrackRequest", () => {
  it("accepts an AIS target by MMSI or context", () => {
    expect(
      parseTrackRequest({ target: { kind: "ais", id: "244060000" } }),
    ).toEqual({ ok: true, ref: { kind: "ais", id: "244060000" } });
    expect(
      parseTrackRequest({
        target: { kind: "ais", id: "vessels.urn:mrn:imo:mmsi:244060000" },
      }),
    ).toMatchObject({ ref: { id: "urn:mrn:imo:mmsi:244060000" } });
  });

  it("accepts a fused target and a position with zoom", () => {
    expect(
      parseTrackRequest({ target: { kind: "fused", id: "targets.radar:7" } }),
    ).toMatchObject({ ok: true, ref: { kind: "fused", id: "radar:7" } });
    expect(
      parseTrackRequest({
        target: {
          kind: "position",
          position: { latitude: 40, longitude: 1 },
          name: "Buoy",
        },
        zoom: 0.5,
      }),
    ).toEqual({
      ok: true,
      ref: { kind: "position", lat: 40, lon: 1, name: "Buoy" },
      zoom: 0.5,
    });
    expect(
      parseTrackRequest({ target: { kind: "ais", id: "1234" }, zoom: "auto" }),
    ).not.toHaveProperty("zoom");
  });

  it("rejects anything else", () => {
    for (const bad of [
      null,
      "x",
      {},
      { target: { kind: "ais" } },
      { target: { kind: "ais", id: "a.navigation" } },
      { target: { kind: "radar", id: "1" } },
      {
        target: { kind: "position", position: { latitude: 91, longitude: 0 } },
      },
      { target: { kind: "ais", id: "1234" }, zoom: 2 },
    ]) {
      expect(parseTrackRequest(bad), JSON.stringify(bad)).toMatchObject({
        ok: false,
      });
    }
  });
});
