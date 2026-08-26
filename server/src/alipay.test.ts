import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  buildAlipayPagePayUrl,
  formatAmount,
  normalizeAlipayKey,
  parseAlipayAmountToCents,
  verifyAlipayParams,
} from "./alipay.js";

test("builds a verifiable RSA2 page payment URL", () => {
  const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKey = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicKey = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  const url = buildAlipayPagePayUrl({
    appId: "2021003154679159",
    gateway: "https://openapi.alipay.com/gateway.do",
    notifyUrl: "https://api.example.com/payments/alipay/notify",
    returnUrl: "https://api.example.com/payments/alipay/return",
    outTradeNo: "OSJ202608252359000001",
    subject: "Ozon SJSQ 月卡",
    totalAmountCents: 6900,
    privateKey,
  });

  const parsed = new URL(url);
  const params = Object.fromEntries(parsed.searchParams.entries());
  assert.equal(params.method, "alipay.trade.page.pay");
  assert.equal(params.sign_type, "RSA2");
  assert.equal(verifyAlipayParams(params, publicKey), true);
  assert.equal(JSON.parse(params.biz_content).total_amount, "69.00");
});

test("normalizes raw RSA2048 key material", () => {
  const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicDer = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const normalized = normalizeAlipayKey(publicDer, "public");

  assert.match(normalized, /^-----BEGIN PUBLIC KEY-----/);
  assert.match(normalized, /-----END PUBLIC KEY-----$/);
  assert.doesNotThrow(() => crypto.createPublicKey(normalized));
});

test("parses and formats two-decimal Alipay amounts", () => {
  assert.equal(parseAlipayAmountToCents("69"), 6900);
  assert.equal(parseAlipayAmountToCents("179.00"), 17900);
  assert.equal(parseAlipayAmountToCents("669.9"), 66990);
  assert.equal(parseAlipayAmountToCents("69.999"), null);
  assert.equal(formatAmount(66900), "669.00");
});
