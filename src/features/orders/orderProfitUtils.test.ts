import { describe, expect, it } from "vitest";
import {
  calculateOrderProfit,
  resolveCategoryCost,
  type ShopCategoryCost,
} from "./orderProfitUtils";

describe("order profit utilities", () => {
  it("resolves cost by shop and category", () => {
    const costs: ShopCategoryCost[] = [
      { shopId: "shop-1", category: "手机壳", unitCost: 8 },
      { shopId: "shop-2", category: "手机壳", unitCost: 9.5 },
    ];

    expect(resolveCategoryCost(costs, "shop-1", "手机壳")).toBe(8);
    expect(resolveCategoryCost(costs, "shop-2", "手机壳")).toBe(9.5);
    expect(resolveCategoryCost(costs, "shop-1", "数据线")).toBeUndefined();
  });

  it("calculates gross profit and actual profit after finance fees", () => {
    expect(calculateOrderProfit({
      salesAmount: 100,
      productCost: 40,
      financeFees: 18,
      financeStatus: "synced",
    })).toEqual({
      estimatedGrossProfit: 60,
      actualProfit: 42,
      profitRate: 0.42,
      financeStatus: "synced",
      costStatus: "matched",
    });
  });

  it("does not treat missing cost or pending fees as zero", () => {
    expect(calculateOrderProfit({
      salesAmount: 100,
      financeStatus: "pending",
    })).toEqual({
      estimatedGrossProfit: undefined,
      actualProfit: undefined,
      profitRate: undefined,
      financeStatus: "pending",
      costStatus: "missing",
    });
  });

  it("allows zero sales without dividing by zero", () => {
    expect(calculateOrderProfit({
      salesAmount: 0,
      productCost: 0,
      financeFees: 0,
      financeStatus: "synced",
    }).profitRate).toBeUndefined();
  });
});