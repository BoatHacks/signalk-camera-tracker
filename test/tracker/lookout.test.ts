import { describe, expect, it } from "vitest";
import { selectRound } from "../../src/tracker/lookout.js";
import type { Candidate } from "../../src/targets/target-source.js";

const vessel = (
  id: string,
  range: number,
  over: Partial<Candidate> = {},
): Candidate => ({
  kind: "ais",
  id,
  label: id,
  range,
  bearing: 1,
  ageMs: 1000,
  ...over,
});
const ids = (list: Candidate[]) => list.map((c) => c.id);
const options = { rangeMetres: 5000, max: 8 };

describe("lookout round selection", () => {
  it("takes the vessels within range, nearest first", () => {
    const round = selectRound(
      [vessel("far", 9000), vessel("b", 3000), vessel("a", 400)],
      options,
    );
    expect(ids(round)).toEqual(["a", "b"]);
  });

  it("includes a vessel exactly at the limit", () => {
    expect(ids(selectRound([vessel("edge", 5000)], options))).toEqual(["edge"]);
  });

  it("leaves out what the camera cannot turn to", () => {
    const round = selectRound([vessel("a", 400), vessel("b", 500)], {
      ...options,
      canReach: (c) => c.id !== "a",
    });
    expect(ids(round)).toEqual(["b"]);
  });

  it("keeps at most the nearest few", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      vessel(`v${i}`, 100 + i * 10),
    );
    expect(ids(selectRound(many, { ...options, max: 8 }))).toEqual(
      many.slice(0, 8).map((c) => c.id),
    );
  });

  it("puts vessels with a collision alert first, the more serious first", () => {
    const alerts = new Map([
      ["warn", { rank: 2 }],
      ["alarm", { rank: 3 }],
    ]);
    const round = selectRound(
      [
        vessel("near", 100),
        vessel("warn", 4000),
        vessel("alarm", 4500),
        vessel("mid", 200),
      ],
      { ...options, alerts },
    );
    expect(ids(round)).toEqual(["alarm", "warn", "near", "mid"]);
  });

  it("orders alerts of one level by time to the closest approach, then range", () => {
    const alerts = new Map([
      ["late", { rank: 2, tcpa: 300 }],
      ["soon", { rank: 2, tcpa: 60 }],
      ["unknown", { rank: 2 }],
    ]);
    const round = selectRound(
      [vessel("unknown", 100), vessel("late", 900), vessel("soon", 800)],
      { ...options, alerts },
    );
    expect(ids(round)).toEqual(["soon", "late", "unknown"]);
  });

  it("lists a vessel once", () => {
    expect(
      ids(selectRound([vessel("a", 100), vessel("a", 100)], options)),
    ).toEqual(["a"]);
  });

  it("is empty when nobody qualifies", () => {
    expect(selectRound([], options)).toEqual([]);
    expect(selectRound([vessel("far", 9000)], options)).toEqual([]);
  });
});
