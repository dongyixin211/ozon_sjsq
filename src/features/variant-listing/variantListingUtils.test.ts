import { describe, expect, it } from "vitest";
import { browserLocalImageUrl, defaultVariantDefinition, loadMultiVariantPaths, parseVariantTemplatePayload, saveMultiVariantPaths, templateAttributeOptions, guessTemplateAttributeId } from "./variantListingUtils";

describe("variant listing utilities", () => {
  it("creates one-based image defaults", () => {
    expect(defaultVariantDefinition(1)).toMatchObject({ order: 1, weight: "", primaryImageIndex: 1, colorImageIndex: 1 });
  });

  it("rejects invalid saved payloads instead of silently repairing them", () => {
    expect(() => parseVariantTemplatePayload({ variants: [] })).toThrow(/变体/);
  });

  it("sorts variants by order and preserves independent indexes", () => {
    const result = parseVariantTemplatePayload({
      sourceShopId: "shop", categoryId: 1, typeId: 2, templateOfferId: "T",
      templateProductPayload: {}, mergeAttributeId: 1, mergeValuePrefix: "4#",
      sizeAttributeId: 2, lengthAttributeId: 3, widthAttributeId: 4,
      baseTitleSizeText: "", priceMode: "fixed",
      variants: [
        { order: 2, size: "b", length: "2", width: "2", priceValue: "2", primaryImageIndex: 3, colorImageIndex: 1 },
        { order: 1, size: "a", length: "1", width: "1", priceValue: "1", primaryImageIndex: 1, colorImageIndex: 4 },
      ],
    });
    expect(result.variants.map((item) => item.order)).toEqual([1, 2]);
    expect(result.variants[0].primaryImageIndex).toBe(1);
    expect(result.variants[0].colorImageIndex).toBe(4);
  });
  it("builds a browser-safe local image preview URL", () => {
    expect(browserLocalImageUrl(String.raw`D:\images\1.jpg`)).toBe("http://127.0.0.1:17641/browser-image?path=D%3A%5Cimages%5C1.jpg");
  });

  it("loads remembered paths before ordinary listing defaults", () => {
    const storage = new Map<string, string>();
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    };
    expect(loadMultiVariantPaths({ excelPath: "default.xlsx", imageRoot: "default-images" }, adapter)).toEqual({ excelPath: "default.xlsx", imageRoot: "default-images" });
    saveMultiVariantPaths({ excelPath: "remembered.xlsx", imageRoot: "remembered-images" }, adapter);
    expect(loadMultiVariantPaths({ excelPath: "default.xlsx", imageRoot: "default-images" }, adapter)).toEqual({ excelPath: "remembered.xlsx", imageRoot: "remembered-images" });
  });

  it("lists real template attributes and guesses matching fields", () => {
    const options = templateAttributeOptions({ attributes: [
      { id: 111, name: "型号", values: [{ value: "4#" }] },
      { id: 222, attribute_name: "长度", values: [{ value: "150" }] },
      { id: 333, title: "宽度", values: [{ value: "90" }] },
    ] });
    expect(options[0]).toMatchObject({ id: 111, name: "型号", value: "4#" });
    expect(guessTemplateAttributeId(options, 999, ["型号", "model"])).toBe(111);
    expect(guessTemplateAttributeId(options, 222, ["长度"])).toBe(222);
  });});




