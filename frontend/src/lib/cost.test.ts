import { describe, expect, it } from "vitest";
import { costLines, dollars } from "./cost";

describe("run cost", () => {
  it.each([
    [0, "$0"],
    [0.0005473, "$0.00055"],
    [0.000011, "$0.000011"],
    [0.0999, "$0.100"],
    [0.547, "$0.55"],
    [1.2, "$1.20"],
    [12.4, "$12"],
  ])("writes %d as %s", (usd, text) => expect(dollars(usd)).toBe(text));

  it("puts the dearest service first, with its share", () => {
    const lines = costLines({
      usd: 4,
      region: "ap-south-1",
      items: [
        { service: "dynamodb", quantity: 1, usd: 1 },
        { service: "lambda", quantity: 5, gbSeconds: 2.345, usd: 3 },
      ],
    });
    expect(lines.map((l) => [l.name, l.used, l.share])).toEqual([
      ["Lambda", "5 runs, 2.3 GB-seconds", 0.75],
      ["DynamoDB", "1 KB saved", 0.25],
    ]);
  });

  it("copes with a run that cost nothing", () => {
    expect(costLines({ usd: 0, region: "x", items: [{ service: "dynamodb", quantity: 0, usd: 0 }] })[0].share).toBe(0);
  });
});
