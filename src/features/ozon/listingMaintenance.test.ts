import { describe, expect, it } from "vitest";
import { parsePriceOverrides } from "./listingMaintenance";

describe("parsePriceOverrides", () => {
  it("parses one fixed price per offer id", () => {
    expect(parsePriceOverrides("Z3BMLLjwpm=59\nZ3BMLLjwpm_1 = 69")).toEqual([
      { offerId: "Z3BMLLjwpm", actionPrice: "59" },
      { offerId: "Z3BMLLjwpm_1", actionPrice: "69" },
    ]);
  });

  it("rejects malformed or duplicate overrides", () => {
    expect(() => parsePriceOverrides("=59")).toThrow("货号不能为空");
    expect(() => parsePriceOverrides("SKU=0")).toThrow("活动价格必须大于 0");
    expect(() => parsePriceOverrides("SKU=59\nSKU=69")).toThrow("货号重复");
  });
});
