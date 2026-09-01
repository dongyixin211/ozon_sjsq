import { z } from "zod";
import type { VariantDefinition, VariantListingTemplatePayload } from "@shared/types";

export const MULTI_VARIANT_TEMPLATE_KIND = "multi_variant_listing";

const variantSchema = z.object({
  order: z.number().int().positive(),
  size: z.string(),
  length: z.string(),
  width: z.string(),
  weight: z.string().default(""),
  priceValue: z.string(),
  primaryImageIndex: z.number().int().positive(),
  colorImageIndex: z.number().int().positive(),
});

const templateSchema = z.object({
  sourceShopId: z.string().min(1, "妯℃澘鏉ユ簮搴楅摵涓嶈兘涓虹┖"),
  categoryId: z.number().int().positive(),
  typeId: z.number().int().positive(),
  templateOfferId: z.string().min(1, "妯℃澘鍟嗗搧涓嶈兘涓虹┖"),
  templateProductPayload: z.record(z.unknown()),
  mergeAttributeId: z.number().int().positive(),
  mergeValuePrefix: z.string(),
  sizeAttributeId: z.number().int().positive(),
  lengthAttributeId: z.number().int().positive(),
  widthAttributeId: z.number().int().positive(),
  baseTitleSizeText: z.string(),
  priceMode: z.enum(["fixed", "base_adjustment"]),
  variants: z.array(variantSchema).min(1, "至少需要一个变体"),
});

export function defaultVariantDefinition(order: number): VariantDefinition {
  return { order, size: "", length: "", width: "", weight: "", priceValue: "", primaryImageIndex: 1, colorImageIndex: 1 };
}

export function parseVariantTemplatePayload(payload: unknown): VariantListingTemplatePayload {
  if (payload && typeof payload === "object" && "variants" in payload && Array.isArray(payload.variants) && payload.variants.length === 0) {
    throw new Error("至少需要一个变体");
  }
  const parsed = templateSchema.safeParse(payload);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "鍙樹綋妯℃澘鏍煎紡鏃犳晥";
    throw new Error(message);
  }
  const orders = new Set<number>();
  for (const variant of parsed.data.variants) {
    if (orders.has(variant.order)) throw new Error("鍙樹綋椤哄簭涓嶈兘閲嶅");
    orders.add(variant.order);
  }
  return {
    ...parsed.data,
    variants: [...parsed.data.variants].sort((left, right) => left.order - right.order),
  };
}

export function templatePayloadFromDraft(payload: VariantListingTemplatePayload): VariantListingTemplatePayload {
  return parseVariantTemplatePayload(JSON.parse(JSON.stringify(payload)));
}

export function previewImagePath(paths: string[], oneBasedIndex: number): string {
  return paths[oneBasedIndex - 1] ?? "";
}

export type TemplateAttributeOption = {
  id: number;
  label: string;
  name: string;
  value: string;
};

export function templateAttributeOptions(payload: unknown): TemplateAttributeOption[] {
  if (!payload || typeof payload !== "object") return [];
  const attributes = (payload as { attributes?: unknown }).attributes;
  if (!Array.isArray(attributes)) return [];
  return attributes.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "number" ? record.id : Number(record.id);
    if (!Number.isInteger(id) || id <= 0) return [];
    const name = [record.name, record.attribute_name, record.title]
      .find((value): value is string => typeof value === "string" && value.trim().length > 0)?.trim() ?? "未命名属性";
    const values = Array.isArray(record.values) ? record.values : [];
    const value = values[0] && typeof values[0] === "object" && typeof (values[0] as { value?: unknown }).value === "string"
      ? (values[0] as { value: string }).value
      : "";
    return [{ id, name, value, label: `${name}（ID: ${id}）${value ? ` · 当前值：${value}` : ""}` }];
  });
}

export function guessTemplateAttributeId(options: TemplateAttributeOption[], currentId: number, keywords: string[]): number {
  if (options.some((option) => option.id === currentId)) return currentId;
  const match = options.find((option) => keywords.some((keyword) => option.name.toLowerCase().includes(keyword)));
  return match?.id ?? 0;
}
const MULTI_VARIANT_PATHS_KEY = "ozon-sjsq:multi-variant-paths:v1";
const LOCAL_ASSISTANT_URL = "http://127.0.0.1:17641";

type PathStorage = Pick<Storage, "getItem" | "setItem">;

export type MultiVariantPaths = {
  excelPath: string;
  imageRoot: string;
};

export function browserLocalImageUrl(path: string): string {
  return `${LOCAL_ASSISTANT_URL}/browser-image?path=${encodeURIComponent(path)}`;
}

export function loadMultiVariantPaths(defaults: MultiVariantPaths, storage: PathStorage = window.localStorage): MultiVariantPaths {
  try {
    const saved = JSON.parse(storage.getItem(MULTI_VARIANT_PATHS_KEY) || "null") as Partial<MultiVariantPaths> | null;
    return {
      excelPath: typeof saved?.excelPath === "string" && saved.excelPath ? saved.excelPath : defaults.excelPath,
      imageRoot: typeof saved?.imageRoot === "string" && saved.imageRoot ? saved.imageRoot : defaults.imageRoot,
    };
  } catch {
    return defaults;
  }
}

export function saveMultiVariantPaths(paths: MultiVariantPaths, storage: PathStorage = window.localStorage): void {
  storage.setItem(MULTI_VARIANT_PATHS_KEY, JSON.stringify(paths));
}

