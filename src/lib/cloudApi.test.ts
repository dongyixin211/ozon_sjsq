import { describe, expect, it } from "vitest";
import { deriveAssetSku } from "./cloudApi";

describe("deriveAssetSku", () => {
  it("uses the first folder name for folder uploads", () => {
    expect(deriveAssetSku({
      name: "1_DYX202604121422_01_3x4.png",
      webkitRelativePath: "DYX202604121422/1_DYX202604121422_01_3x4.png",
    })).toBe("DYX202604121422");
  });

  it("uses the image filename for single-image uploads", () => {
    expect(deriveAssetSku({
      name: "DYX202604121422.png",
      webkitRelativePath: "",
    })).toBe("DYX202604121422");
  });
});
