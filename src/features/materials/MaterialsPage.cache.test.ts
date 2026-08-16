import { afterEach, describe, expect, it } from "vitest";
import type { AppSettings } from "@shared/types";
import { readMaterialForm } from "./MaterialsPage";

const cacheKey = "ozon-sjsq.materials-form.v1";

const settings = {
  defaultSourceRoot: "D:/temu/products/3x4",
  contentRoot: "D:/temu/products/titles",
  materialTitleSourceRoot: "套图",
  materialTitleOutputRoot: "套图",
} as AppSettings;

describe("material form path recovery", () => {
  afterEach(() => window.localStorage.clear());

  it("falls back to complete default paths when saved title paths only contain a folder name", () => {
    window.localStorage.setItem(cacheKey, JSON.stringify({
      titleSourceRoot: "套图",
      titleOutputRoot: "套图",
    }));

    const form = readMaterialForm(settings);

    expect(form.titleSourceRoot).toBe("D:/temu/products/3x4");
    expect(form.titleOutputRoot).toBe("D:/temu/products/titles");
  });
});