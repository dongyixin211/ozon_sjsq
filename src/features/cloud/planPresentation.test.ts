import { describe, expect, it } from "vitest";
import { getPlanPresentation } from "./LicensePage";

describe("membership plan presentation", () => {
  it("keeps quarterly as the featured plan", () => {
    expect(getPlanPresentation("quarterly")).toEqual({ tone: "popular", badge: "最受欢迎", subtitle: "平衡价格与权益" });
  });

  it("gives each non-featured plan a distinct sales message", () => {
    expect(getPlanPresentation("monthly").subtitle).toBe("灵活体验会员权益");
    expect(getPlanPresentation("yearly").badge).toBe("长期更划算");
  });
});
