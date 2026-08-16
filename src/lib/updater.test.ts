import { beforeEach, describe, expect, it, vi } from "vitest";

const updater = vi.hoisted(() => ({
  check: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-updater", () => updater);
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));

import { checkDesktopUpdate } from "./updater";

describe("desktop updater", () => {
  beforeEach(() => {
    updater.check.mockReset();
  });

  it("bypasses manifest caches when checking for updates", async () => {
    updater.check.mockResolvedValue({ body: "notes", version: "0.3.42" });

    await checkDesktopUpdate();

    expect(updater.check).toHaveBeenCalledWith({
      headers: {
        "Cache-Control": "no-cache, no-store",
        Pragma: "no-cache",
      },
    });
  });
});
