import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings, Shop } from "@shared/types";
import { api } from "../../lib/api";
import { MultiVariantListingPage } from "./MultiVariantListingPage";

const shops = [{ id: "shop-1", name: "主店1", clientId: "1", apiKeyStored: true, ossAccessKeyStored: false, enabled: true, createdAt: "", updatedAt: "" }] as Shop[];

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.spyOn(api, "listTemplates").mockResolvedValue([]);
});

describe("MultiVariantListingPage", () => {
  it("shows independent template and batch upload sections", async () => {
    render(<MultiVariantListingPage shops={shops} settings={{} as AppSettings} onChanged={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "变体模板" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "批量上传" })).toBeTruthy();
    await waitFor(() => expect(api.listTemplates).toHaveBeenCalledWith("multi_variant_listing"));
  });

  it("uses one-based image defaults and adds variants without an offer input", () => {
    render(<MultiVariantListingPage shops={shops} settings={{} as AppSettings} onChanged={vi.fn()} />);
    expect((screen.getByLabelText("变体 1 首图第几张") as HTMLInputElement).value).toBe("1");
    expect((screen.getByLabelText("变体 1 颜色样本第几张") as HTMLInputElement).value).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "添加变体" }));
    expect((screen.getByLabelText("变体 2 首图第几张") as HTMLInputElement).value).toBe("1");
    expect(screen.getByText("_1")).toBeTruthy();
    expect(screen.queryByLabelText(/变体货号/)).toBeNull();
  });

  it("offers copy and delete actions for a saved template", async () => {
    vi.spyOn(api, "listTemplates").mockResolvedValueOnce([{
      id: "tpl-1",
      kind: "multi_variant_listing",
      name: "地毯模板",
      createdAt: "",
      updatedAt: "",
      payload: {
        sourceShopId: "shop-1", categoryId: 1, typeId: 2, templateOfferId: "T",
        templateProductPayload: {}, mergeAttributeId: 1, mergeValuePrefix: "4#",
        sizeAttributeId: 2, lengthAttributeId: 3, widthAttributeId: 4,
        baseTitleSizeText: "100x150", priceMode: "fixed",
        variants: [{ order: 1, size: "100x150", length: "150", width: "100", weight: "180", priceValue: "50", primaryImageIndex: 1, colorImageIndex: 1 }],
      },
    }]);
    render(<MultiVariantListingPage shops={shops} settings={{} as AppSettings} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /地毯模板/ }));
    expect(screen.getByRole("button", { name: "复制模板" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除模板" })).toBeTruthy();
  });

  it("uses browser path inputs, restores defaults, and allows direct upload without preflight", async () => {
    vi.spyOn(api, "listTemplates").mockResolvedValueOnce([{ id: "tpl-direct", kind: "multi_variant_listing", name: "直接上传模板", createdAt: "", updatedAt: "", payload: {
        sourceShopId: "shop-1", categoryId: 1, typeId: 2, templateOfferId: "T",
        templateProductPayload: { attributes: [
          { id: 1, name: "型号", values: [{ value: "4#" }] },
          { id: 2, name: "尺寸", values: [{ value: "100x150" }] },
          { id: 3, name: "长度", values: [{ value: "150" }] },
          { id: 4, name: "宽度", values: [{ value: "100" }] },
        ] }, mergeAttributeId: 1, mergeValuePrefix: "4#",
        sizeAttributeId: 2, lengthAttributeId: 3, widthAttributeId: 4,
        baseTitleSizeText: "", priceMode: "fixed",
        variants: [{ order: 1, size: "100x150", length: "150", width: "100", weight: "180", priceValue: "50", primaryImageIndex: 1, colorImageIndex: 1 }],
      } }]);
    const start = vi.spyOn(api, "startMultiVariantUpload").mockResolvedValue({ id: "job-1" } as never);
    render(<MultiVariantListingPage shops={shops} settings={{ uploadExcelPath: "D:\\upload.xlsx", defaultOutputRoot: "D:\\images" } as AppSettings} onChanged={vi.fn()} />);

    expect((screen.getByPlaceholderText("选择现有商品上架 Excel") as HTMLInputElement).value).toBe("D:\\upload.xlsx");
    expect((screen.getByPlaceholderText("包含货号子文件夹的目录") as HTMLInputElement).value).toBe("D:\\images");
    expect(screen.getByRole("button", { name: "选择文件" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "选择文件夹" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /直接上传模板/ }));
    fireEvent.click(screen.getByRole("button", { name: /确认上传/ }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  });

  it("renders browser preview images without calling the Tauri converter", async () => {
    vi.spyOn(api, "listTemplates").mockResolvedValueOnce([{
      id: "tpl-preview", kind: "multi_variant_listing", name: "预览模板", createdAt: "", updatedAt: "",
      payload: {
        sourceShopId: "shop-1", categoryId: 1, typeId: 2, templateOfferId: "T",
        templateProductPayload: { attributes: [
          { id: 1, name: "型号", values: [{ value: "4#" }] }, { id: 2, name: "尺寸", values: [{ value: "100x150" }] },
          { id: 3, name: "长度", values: [{ value: "150" }] }, { id: 4, name: "宽度", values: [{ value: "100" }] },
        ] }, mergeAttributeId: 1, mergeValuePrefix: "4#",
        sizeAttributeId: 2, lengthAttributeId: 3, widthAttributeId: 4,
        baseTitleSizeText: "", priceMode: "fixed",
        variants: [{ order: 1, size: "100x150", length: "150", width: "100", weight: "180", priceValue: "50", primaryImageIndex: 1, colorImageIndex: 1 }],
      },
    }]);
    vi.spyOn(api, "preflightMultiVariantUpload").mockResolvedValue({
      issues: [],
      groups: [{
        baseOfferId: "SKU1", title: "商品", imagePaths: ["D:\\images\\SKU1\\1.jpg"], valid: true, errors: [],
        variants: [{ offerId: "SKU1", title: "商品 100x150", size: "100x150", price: "50.00", primaryImagePath: "D:\\images\\SKU1\\1.jpg", colorImagePath: "D:\\images\\SKU1\\1.jpg" }],
      }],
    });
    render(<MultiVariantListingPage shops={shops} settings={{ uploadExcelPath: "D:\\upload.xlsx", defaultOutputRoot: "D:\\images" } as AppSettings} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /预览模板/ }));
    fireEvent.click(screen.getByRole("button", { name: "执行预检" }));
    const image = await screen.findByAltText("SKU1 首图");
    expect((image as HTMLImageElement).src).toContain("127.0.0.1:17641/browser-image?path=");
    expect(screen.getByRole("button", { name: /确认上传 \(1\)/ })).toBeTruthy();
  });

  it("reads category attribute names and replaces manual ID inputs with selectors", async () => {
    vi.spyOn(api, "getProductInfo").mockResolvedValue({ result: { items: [{ description_category_id: 10, type_id: 20 }] } } as never);
    vi.spyOn(api, "getProductAttributes").mockResolvedValue({ result: [{ description_category_id: 10, type_id: 20, attributes: [
      { id: 101, values: [{ value: "4#" }] },
      { id: 102, values: [{ value: "90x140" }] },
      { id: 103, values: [{ value: "140" }] },
      { id: 104, values: [{ value: "90" }] },
    ] }] } as never);
    vi.spyOn(api, "getProductDescription").mockResolvedValue({ result: {} } as never);
    vi.spyOn(api, "getCategoryAttributes").mockResolvedValue({ result: [
      { id: 101, name: "型号" }, { id: 102, name: "尺寸" }, { id: 103, name: "长度" }, { id: 104, name: "宽度" },
    ] } as never);
    render(<MultiVariantListingPage shops={shops} settings={{} as AppSettings} onChanged={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("模板商品货号"), { target: { value: "SKU-1" } });
    fireEvent.click(screen.getByRole("button", { name: "读取" }));
    await waitFor(() => expect(api.getCategoryAttributes).toHaveBeenCalledWith("shop-1", 10, 20));
    expect((screen.getByLabelText("合并属性（型号）") as HTMLSelectElement).value).toBe("101");
    expect((screen.getByLabelText("尺寸属性") as HTMLSelectElement).value).toBe("102");
    expect((screen.getByLabelText("长度属性") as HTMLSelectElement).value).toBe("103");
    expect((screen.getByLabelText("宽度属性") as HTMLSelectElement).value).toBe("104");
    expect(screen.queryByLabelText("合并属性 ID")).toBeNull();
  });

  it("lets each variant use an independent product weight", () => {
    render(<MultiVariantListingPage shops={shops} settings={{} as AppSettings} onChanged={vi.fn()} />);
    const firstWeight = screen.getByLabelText("变体 1 重量（g）") as HTMLInputElement;
    fireEvent.change(firstWeight, { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "添加变体" }));
    const secondWeight = screen.getByLabelText("变体 2 重量（g）") as HTMLInputElement;
    fireEvent.change(secondWeight, { target: { value: "320" } });
    expect(firstWeight.value).toBe("200");
    expect(secondWeight.value).toBe("320");
  });
});