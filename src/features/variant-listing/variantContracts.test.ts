import { describe, expect, it } from "vitest";
import type { MultiVariantUploadRequest, VariantListingTemplatePayload } from "@shared/types";

describe("variant listing contracts", () => {
  it("preserves independent primary and color image indexes", () => {
    const template: VariantListingTemplatePayload = {
      sourceShopId: "shop-1",
      categoryId: 17028730,
      typeId: 92692,
      templateOfferId: "TEMPLATE",
      templateProductPayload: { offer_id: "TEMPLATE" },
      mergeAttributeId: 9048,
      mergeValuePrefix: "4#",
      sizeAttributeId: 6765,
      lengthAttributeId: 8415,
      widthAttributeId: 8416,
      baseTitleSizeText: "100x150",
      priceMode: "fixed",
      variants: [
        {
          order: 1,
          size: "90x140",
          length: "140",
          width: "90",
          weight: "200",
          priceValue: "60",
          primaryImageIndex: 1,
          colorImageIndex: 4,
        },
      ],
    };
    const request: MultiVariantUploadRequest = {
      shopId: "shop-1",
      excelPath: "items.xlsx",
      imageRoot: "images",
      template,
    };

    expect(JSON.parse(JSON.stringify(request)).template.variants[0]).toMatchObject({
      weight: "200",
      primaryImageIndex: 1,
      colorImageIndex: 4,
    });
  });
});
