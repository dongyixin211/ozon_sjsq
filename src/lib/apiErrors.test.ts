import { describe, expect, it } from "vitest";
import { friendlyApiErrorMessage } from "./api";

describe("friendlyApiErrorMessage", () => {
  it("explains a missing Ozon item without blaming the local assistant", () => {
    expect(friendlyApiErrorMessage('Ozon HTTP 404: {"code":5,"message":"item not found"}')).toBe(
      "Ozon 未找到该商品，请检查商品货号是否正确，并确认该商品属于当前选择的店铺",
    );
  });

  it("keeps a useful generic Ozon status message", () => {
    expect(friendlyApiErrorMessage("Ozon HTTP 500: upstream failed")).toBe("Ozon 服务请求失败（HTTP 500）：upstream failed");
  });
});
