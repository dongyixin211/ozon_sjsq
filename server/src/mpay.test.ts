import test from "node:test";
import assert from "node:assert/strict";
import { buildMpaySignContent, signMpayParams } from "./mpay.js";

test("builds MPay signing content without sign fields", () => {
  assert.equal(buildMpaySignContent({ pid: "1000", type: "alipay", out_trade_no: "OSJ-test", money: "69.00", name: "Ozon SJSQ 月卡", sign: "ignored", sign_type: "MD5" }), "money=69.00&name=Ozon SJSQ 月卡&out_trade_no=OSJ-test&pid=1000&type=alipay");
});

test("signs an MPay request with the merchant secret", () => {
  assert.equal(signMpayParams({ pid: "1000", type: "alipay", money: "69.00" }, "merchant-secret"), "c694ec371d6a3e84271d7f0ca1fb7424");
});
