import crypto from "node:crypto";
import { config } from "./config.js";

export type MpayParamValue = string | number | undefined | null;
export type MpayParams = Record<string, MpayParamValue>;

export function buildMpaySignContent(params: MpayParams): string {
  return Object.keys(params)
    .filter((key) => key !== "sign" && key !== "sign_type" && params[key] !== undefined && params[key] !== null && params[key] !== "")
    .sort()
    .map((key) => `${key}=${String(params[key])}`)
    .join("&");
}

export function signMpayParams(params: MpayParams, secret: string): string {
  return crypto.createHash("md5").update(`${buildMpaySignContent(params)}${secret}`, "utf8").digest("hex");
}

export function verifyMpayParams(params: MpayParams, secret: string): boolean {
  const sign = typeof params.sign === "string" ? params.sign : "";
  if (!sign) return false;
  const expected = signMpayParams(params, secret);
  return sign.length === expected.length && crypto.timingSafeEqual(Buffer.from(sign), Buffer.from(expected));
}

export function getMpayConfig() {
  return {
    enabled: config.MPAY_ENABLED,
    baseUrl: config.MPAY_BASE_URL.replace(/\/$/, ""),
    pid: config.MPAY_PID,
    secret: config.MPAY_SECRET,
    notifyUrl: config.MPAY_NOTIFY_URL || `${config.PUBLIC_API_BASE_URL}/payments/mpay/notify`,
    returnUrl: config.MPAY_RETURN_URL || `${config.PUBLIC_API_BASE_URL}/payments/mpay/return`,
  };
}

export async function createMpayPayment(input: {
  outTradeNo: string;
  name: string;
  amount: string;
  notifyUrl: string;
  returnUrl: string;
  param: string;
}): Promise<{ payUrl: string; tradeNo?: string }> {
  const settings = getMpayConfig();
  const params: MpayParams = {
    pid: settings.pid,
    type: "alipay",
    out_trade_no: input.outTradeNo,
    notify_url: input.notifyUrl,
    return_url: input.returnUrl,
    name: input.name,
    money: input.amount,
    param: input.param,
    sign_type: "MD5",
  };
  const signed = { ...params, sign: signMpayParams(params, settings.secret) };
  const response = await fetch(`${settings.baseUrl}/mapi`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(Object.entries(signed).map(([key, value]) => [key, String(value ?? "")])).toString(),
  });
  if (!response.ok) throw new Error(`MPay 下单请求失败（HTTP ${response.status}）`);
  const result = await response.json() as { code?: number; msg?: string; payurl?: string; trade_no?: string };
  if (result.code !== 1 || !result.payurl) throw new Error(result.msg || "MPay 下单失败");
  return { payUrl: result.payurl, tradeNo: result.trade_no };
}
