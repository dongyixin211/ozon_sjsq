import { afterEach, describe, expect, it, vi } from "vitest";
import { pickBrowserPath } from "./browserWorkspace";

describe("browserWorkspace picker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker;
  });

  it("passes the browser-selected directory path to the local client without uploading files", async () => {
    const directory = {
      kind: "directory" as const,
      name: "套图",
      path: "套图",
      fullPath: "D:/temu/商品图/套图",
      async *values() {
        throw new Error("Directory files must not be read during path selection");
      },
    };
    const picker = vi.fn().mockResolvedValue(directory);
    Object.defineProperty(window, "showDirectoryPicker", { value: picker, configurable: true });
    const fetchMock = vi.spyOn(globalThis, "fetch");

    const result = await pickBrowserPath("dir", false);

    expect(result).toEqual({ path: "D:/temu/商品图/套图", label: "D:/temu/商品图/套图" });
    expect(picker).toHaveBeenCalledWith({ mode: "read", id: "ozon-sjsq-directory-picker" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
