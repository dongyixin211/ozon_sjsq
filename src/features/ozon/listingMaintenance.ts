import type { ListingMaintenancePriceOverride } from "@shared/types";

export function parsePriceOverrides(text: string): ListingMaintenancePriceOverride[] {
  const seen = new Set<string>();
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const separator = line.indexOf("=");
      const offerId = (separator >= 0 ? line.slice(0, separator) : line).trim();
      const actionPrice = (separator >= 0 ? line.slice(separator + 1) : "").trim();
      if (!offerId) throw new Error("货号不能为空");
      if (!actionPrice || !Number.isFinite(Number(actionPrice)) || Number(actionPrice) <= 0) {
        throw new Error("活动价格必须大于 0");
      }
      if (seen.has(offerId)) throw new Error("货号重复");
      seen.add(offerId);
      return { offerId, actionPrice };
    });
}

export function formatPriceOverrides(overrides: ListingMaintenancePriceOverride[] = []): string {
  return overrides.map(({ offerId, actionPrice }) => offerId + "=" + actionPrice).join("\n");
}