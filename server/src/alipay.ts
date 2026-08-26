import crypto from "node:crypto";
import fs from "node:fs/promises";
import { config } from "./config.js";

export type AlipayParamValue = string | number | undefined | null;
export type AlipayParams = Record<string, AlipayParamValue>;

export interface AlipayKeyMaterial {
  privateKey: string;
  publicKey: string;
}

export function normalizeAlipayKey(raw: string, kind: "private" | "public"): string {
  const value = raw.trim().replace(/\\n/g, "\n");
  if (value.includes("-----BEGIN")) {
    return value;
  }

  const body = value.replace(/\s+/g, "");
  const header = kind === "private" ? "PRIVATE KEY" : "PUBLIC KEY";
  const lines = body.match(/.{1,64}/g) ?? [];
  return [`-----BEGIN ${header}-----`, ...lines, `-----END ${header}-----`].join("\n");
}

export function buildAlipaySignContent(params: AlipayParams): string {
  return Object.keys(params)
    .filter((key) => key !== "sign" && params[key] !== undefined && params[key] !== null && params[key] !== "")
    .sort()
    .map((key) => `${key}=${String(params[key])}`)
    .join("&");
}

export function signAlipayParams(params: AlipayParams, privateKey: string): string {
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(buildAlipaySignContent(params), "utf8");
  signer.end();
  return signer.sign(privateKey, "base64");
}

export function verifyAlipayParams(params: AlipayParams, publicKey: string): boolean {
  const sign = typeof params.sign === "string" ? params.sign : "";
  if (!sign) return false;
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(buildAlipaySignContent(params), "utf8");
  verifier.end();
  return verifier.verify(publicKey, sign, "base64");
}

export function buildAlipayPagePayUrl(input: {
  appId: string;
  gateway: string;
  notifyUrl: string;
  returnUrl: string;
  outTradeNo: string;
  subject: string;
  totalAmountCents: number;
  privateKey: string;
}): string {
  const params: AlipayParams = {
    app_id: input.appId,
    method: "alipay.trade.page.pay",
    format: "JSON",
    charset: "utf-8",
    sign_type: "RSA2",
    timestamp: new Date().toISOString().slice(0, 19).replace("T", " "),
    version: "1.0",
    notify_url: input.notifyUrl,
    return_url: input.returnUrl,
    biz_content: JSON.stringify({
      out_trade_no: input.outTradeNo,
      product_code: "FAST_INSTANT_TRADE_PAY",
      total_amount: formatAmount(input.totalAmountCents),
      subject: input.subject,
    }),
  };

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...params, sign: signAlipayParams(params, input.privateKey) })) {
    if (value !== undefined && value !== null) {
      query.set(key, String(value));
    }
  }
  return `${input.gateway}${input.gateway.includes("?") ? "&" : "?"}${query.toString()}`;
}

export function parseAlipayAmountToCents(value: string): number | null {
  const match = value.trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const fraction = (match[2] ?? "").padEnd(2, "0");
  const cents = Number(match[1]) * 100 + Number(fraction);
  return Number.isSafeInteger(cents) ? cents : null;
}

export function formatAmount(cents: number): string {
  return (cents / 100).toFixed(2);
}

export function getAlipayConfig() {
  return {
    enabled: config.ALIPAY_ENABLED,
    appId: config.ALIPAY_APP_ID,
    gateway: config.ALIPAY_GATEWAY,
    sellerId: config.ALIPAY_SELLER_ID,
    notifyUrl: config.ALIPAY_NOTIFY_URL || `${config.PUBLIC_API_BASE_URL}/payments/alipay/notify`,
    returnUrl: config.ALIPAY_RETURN_URL || `${config.PUBLIC_API_BASE_URL}/payments/alipay/return`,
    privateKey: config.ALIPAY_PRIVATE_KEY,
    privateKeyPath: config.ALIPAY_PRIVATE_KEY_PATH,
    publicKey: config.ALIPAY_PUBLIC_KEY,
    publicKeyPath: config.ALIPAY_PUBLIC_KEY_PATH,
  };
}

export async function loadAlipayKeys(): Promise<AlipayKeyMaterial> {
  const settings = getAlipayConfig();
  const privateKey = await readKey(settings.privateKey, settings.privateKeyPath, "private");
  const publicKey = await readKey(settings.publicKey, settings.publicKeyPath, "public");
  return { privateKey, publicKey };
}

async function readKey(inlineValue: string, filePath: string, kind: "private" | "public"): Promise<string> {
  if (filePath) {
    return normalizeAlipayKey(await fs.readFile(filePath, "utf8"), kind);
  }
  if (inlineValue) {
    return normalizeAlipayKey(inlineValue, kind);
  }
  throw new Error(`支付宝${kind === "private" ? "应用私钥" : "支付宝公钥"}未配置`);
}
