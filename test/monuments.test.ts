import { describe, expect, it } from "vitest";
import { MONUMENTS } from "../src/data/monuments";
import { monumentShapes } from "../src/map/monuments";
import { trianglesOf } from "../src/map/shapes";

describe("monuments", () => {
  it("reach the height on their card and stand on the ground", () => {
    for (const monument of MONUMENTS) {
      const shapes = monumentShapes(monument);
      expect(shapes.tops[0]! * shapes.stepUp).toBeCloseTo(monument.height, 1);
      const heights = trianglesOf(shapes, monument.name)
        .flat()
        .map(([, , up]) => up);
      expect(Math.min(...heights)).toBe(0);
    }
  });

  it("have faces that point outwards", () => {
    const round = {
      ...MONUMENTS[0]!,
      parts: [
        {
          what: "Cone",
          profile: [
            [2, 0],
            [0, 5],
          ] as [number, number][],
        },
      ],
    };
    const wall = {
      ...MONUMENTS[0]!,
      parts: [
        {
          what: "Wall",
          arc: { radius: 7, thick: 1, from: 0, to: 90 },
          bottom: 0,
          top: 3,
        },
      ],
    };
    // Six times the volume between the faces and the origin: only positive when they point out.
    const volume = (monument: typeof round | typeof wall) =>
      trianglesOf(monumentShapes(monument), monument.name).reduce(
        (sum, [a, b, c]) =>
          sum +
          a![0] * (b![1] * c![2] - b![2] * c![1]) +
          a![1] * (b![2] * c![0] - b![0] * c![2]) +
          a![2] * (b![0] * c![1] - b![1] * c![0]),
        0,
      ) / 6;
    expect(volume(round)).toBeCloseTo((Math.PI * 4 * 5) / 3, 0);
    expect(volume(wall)).toBeCloseTo((Math.PI * 7 * 3) / 2, 0);
  });
});
