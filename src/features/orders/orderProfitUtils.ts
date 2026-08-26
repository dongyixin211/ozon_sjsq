export interface ShopCategoryCost {
  shopId: string;
  category: string;
  unitCost: number;
}

export type FinanceStatus = "pending" | "synced";

export interface OrderProfitInput {
  salesAmount?: number;
  productCost?: number;
  financeFees?: number;
  financeStatus: FinanceStatus;
}

export interface OrderProfitResult {
  estimatedGrossProfit?: number;
  actualProfit?: number;
  profitRate?: number;
  financeStatus: FinanceStatus;
  costStatus: "matched" | "missing";
}

export function resolveCategoryCost(
  costs: ShopCategoryCost[],
  shopId: string | undefined,
  category: string | undefined,
) {
  if (!shopId || !category) return undefined;
  return costs.find((item) => item.shopId === shopId && item.category === category)?.unitCost;
}

export function calculateOrderProfit(input: OrderProfitInput): OrderProfitResult {
  const salesAmount = finiteNonNegative(input.salesAmount);
  const productCost = finiteNonNegative(input.productCost);
  const financeFees = finiteNonNegative(input.financeFees);
  const estimatedGrossProfit = salesAmount !== undefined && productCost !== undefined
    ? roundMoney(salesAmount - productCost)
    : undefined;
  const actualProfit = estimatedGrossProfit !== undefined
    && input.financeStatus === "synced"
    && financeFees !== undefined
    ? roundMoney(estimatedGrossProfit - financeFees)
    : undefined;
  return {
    estimatedGrossProfit,
    actualProfit,
    profitRate: actualProfit !== undefined && salesAmount !== undefined && salesAmount > 0
      ? roundRate(actualProfit / salesAmount)
      : undefined,
    financeStatus: input.financeStatus,
    costStatus: productCost === undefined ? "missing" : "matched",
  };
}

function finiteNonNegative(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundRate(value: number) {
  return Math.round((value + Number.EPSILON) * 10_000) / 10_000;
}
export function enrichOrderProfit<T extends {
  shopId?: string;
  category?: string;
  products?: Array<{ quantity: number }>;
  salesAmount?: number;
  productCost?: number;
  financeFees?: number;
  financeStatus?: FinanceStatus;
}>(row: T, costs: ShopCategoryCost[]): T & OrderProfitResult {
  const category = row.category?.trim();
  const unitCost = resolveCategoryCost(costs, row.shopId, category);
  const quantity = row.products?.reduce((sum, product) => sum + Math.max(0, product.quantity || 0), 0) || 0;
  const productCost = row.productCost ?? (unitCost !== undefined ? unitCost * quantity : undefined);
  return {
    ...row,
    ...calculateOrderProfit({
      salesAmount: row.salesAmount,
      productCost,
      financeFees: row.financeFees,
      financeStatus: row.financeStatus ?? "pending",
    }),
    productCost,
  };
}