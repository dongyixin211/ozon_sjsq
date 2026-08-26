import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { AppSettings } from "@shared/types";
import { defaultSettings } from "../../lib/api";
import { MaterialsPage, readMaterialForm } from "./MaterialsPage";

const cacheKey = "ozon-sjsq.materials-form.v1";

const settings = {
  defaultSourceRoot: "D:/temu/products/3x4",
  contentRoot: "D:/temu/products/titles",
  materialTitleSourceRoot: "套图",
  materialTitleOutputRoot: "套图",
} as AppSettings;

vi.mock("../../lib/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../lib/api")>();
  return {
    ...original,
    api: {
      ...original.api,
      listAiModels: vi.fn().mockResolvedValue([]),
      saveSettings: vi.fn().mockImplementation(async (nextSettings: AppSettings) => nextSettings),
    },
  };
});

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

describe("title prompt presets", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("keeps the existing template unchanged when a new template is edited", () => {
    window.localStorage.setItem("ozon-sjsq.title-prompt-presets.v1", JSON.stringify({
      selectedId: "666",
      presets: [{ id: "666", name: "666", prompt: "old prompt" }],
    }));
    vi.spyOn(window, "prompt").mockReturnValue("77");

    const { container } = render(
      <MaterialsPage
        mode="title"
        settings={{ ...defaultSettings, titlePromptTemplate: "old prompt" }}
        onChanged={vi.fn()}
        onJobStarted={vi.fn()}
      />,
    );

    const titlePromptInput = container.querySelector("textarea");
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    expect(titlePromptInput).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "新建" }));
    expect((titlePromptInput as HTMLTextAreaElement).value).toBe("");

    fireEvent.change(titlePromptInput!, { target: { value: "new prompt" } });
    const newTemplateId = [...select.options].find((option) => option.text === "77")?.value;
    expect(newTemplateId).toBeTruthy();
    fireEvent.change(select, { target: { value: "666" } });

    expect((titlePromptInput as HTMLTextAreaElement).value).toBe("old prompt");
    fireEvent.change(select, { target: { value: newTemplateId } });
    expect((titlePromptInput as HTMLTextAreaElement).value).toBe("new prompt");
  });
});
