import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireMembershipSubscription } from "../auth.js";
import { createMpayPayment, getMpayConfig, verifyMpayParams } from "../mpay.js";
import { planRules, type PlanCode } from "../config.js";
import { pool, withTransaction } from "../db.js";
import { AppError } from "../errors.js";
import { newId } from "../security.js";

const createPaymentSchema = z.object({ plan: z.enum(["monthly", "quarterly", "yearly"]) });
const paymentIdSchema = z.object({ paymentId: z.string().uuid() });

export async function paymentRoutes(app: FastifyInstance) {
  app.get("/payments/alipay/plans", { preHandler: [requireAuth] }, async () => ({
    ok: true,
    plans: Object.entries(planRules).map(([code, rule]) => ({ code, label: rule.label, days: rule.days, amountCents: rule.priceCents, amount: formatAmount(rule.priceCents) })),
  }));

  app.post("/payments/alipay/create", { preHandler: [requireAuth] }, async (request) => {
    const body = createPaymentSchema.parse(request.body);
    const rule = planRules[body.plan];
    const mpay = getConfiguredMpay();
    const paymentId = newId();
    const outTradeNo = `OSJ${Date.now()}${paymentId.replaceAll("-", "").slice(0, 20)}`;
    await pool.query(`INSERT INTO membership_payment_orders (id, user_id, plan, out_trade_no, amount_cents) VALUES ($1, $2, $3, $4, $5)`, [paymentId, request.currentUser!.id, body.plan, outTradeNo, rule.priceCents]);
    try {
      const payment = await createMpayPayment({ outTradeNo, name: `Ozon SJSQ ${rule.label}`, amount: formatAmount(rule.priceCents), notifyUrl: mpay.notifyUrl, returnUrl: `${mpay.returnUrl}?paymentId=${encodeURIComponent(paymentId)}`, param: paymentId });
      return { ok: true, paymentId, outTradeNo, plan: body.plan, planLabel: rule.label, amountCents: rule.priceCents, amount: formatAmount(rule.priceCents), payUrl: payment.payUrl };
    } catch (error) {
      await pool.query(`UPDATE membership_payment_orders SET status = 'failed', updated_at = now() WHERE id = $1 AND status = 'pending'`, [paymentId]);
      throw error;
    }
  });

  app.get("/payments/alipay/history", { preHandler: [requireAuth] }, async (request) => {
    const result = await pool.query(`SELECT id, plan, amount_cents, status, out_trade_no, alipay_trade_no, paid_at, created_at FROM membership_payment_orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`, [request.currentUser!.id]);
    return { ok: true, payments: result.rows.map(toPaymentStatus) };
  });

  app.get("/payments/:paymentId/status", { preHandler: [requireAuth] }, async (request) => {
    const { paymentId } = paymentIdSchema.parse(request.params);
    const result = await pool.query(`SELECT id, plan, amount_cents, status, out_trade_no, alipay_trade_no, paid_at, created_at FROM membership_payment_orders WHERE id = $1 AND user_id = $2`, [paymentId, request.currentUser!.id]);
    const row = result.rows[0];
    if (!row) throw new AppError(404, "PAYMENT_NOT_FOUND", "支付订单不存在");
    return { ok: true, payment: toPaymentStatus(row) };
  });

  const handleMpayNotification = async (request: any, reply: any) => {
    const params = normalizeNotifyParams(request.body ?? request.query);
    try {
      await processMpayNotification(params);
      return reply.type("text/plain; charset=utf-8").send("success");
    } catch (error) {
      request.log.warn({ error: error instanceof Error ? error.message : String(error) }, "MPay ????????");
      return reply.type("text/plain; charset=utf-8").send("fail");
    }
  };
  app.post("/payments/mpay/notify", handleMpayNotification);
  app.get("/payments/mpay/notify", handleMpayNotification);

  app.get("/payments/mpay/return", async (request, reply) => renderPaymentReturn(request.query as Record<string, unknown>, reply));
  app.get("/payments/alipay/return", async (request, reply) => renderPaymentReturn(request.query as Record<string, unknown>, reply));
}

async function processMpayNotification(params: Record<string, string>) {
  const mpay = getConfiguredMpay();
  if (!verifyMpayParams(params, mpay.secret)) throw new Error("MPay 通知签名校验失败");
  if (params.pid !== mpay.pid) throw new Error("MPay 商户编号不匹配");
  if (params.trade_status !== "TRADE_SUCCESS" && params.trade_status !== "TRADE_FINISHED") return;
  const outTradeNo = params.out_trade_no;
  const tradeNo = params.trade_no;
  const amountCents = parseMpayAmountToCents(params.money ?? "");
  if (!outTradeNo || !tradeNo || amountCents === null) throw new Error("MPay 通知缺少订单或金额");

  await withTransaction(async (client) => {
    const paymentResult = await client.query(`SELECT id, user_id, plan, amount_cents, status FROM membership_payment_orders WHERE out_trade_no = $1 FOR UPDATE`, [outTradeNo]);
    const payment = paymentResult.rows[0];
    if (!payment) throw new Error("MPay 通知对应的本地订单不存在");
    if (payment.amount_cents !== amountCents) throw new Error("MPay 通知金额与本地订单不一致");
    if (payment.status === "paid") return;
    if (payment.status !== "pending") throw new Error("本地支付订单状态不允许入账");
    const rule = planRules[payment.plan as PlanCode];
    if (!rule) throw new Error("本地支付订单套餐无效");
    const userResult = await client.query(`SELECT membership_expires_at FROM users WHERE id = $1 FOR UPDATE`, [payment.user_id]);
    const user = userResult.rows[0];
    if (!user) throw new Error("支付订单用户不存在");
    const currentExpiry = user.membership_expires_at ? new Date(user.membership_expires_at).getTime() : 0;
    const expiresAt = new Date(Math.max(Date.now(), currentExpiry) + rule.days * 24 * 60 * 60 * 1000);
    await client.query(`UPDATE membership_payment_orders SET status = 'paid', alipay_trade_no = $2, notify_payload = $3::jsonb, paid_at = now(), updated_at = now() WHERE id = $1`, [payment.id, tradeNo, JSON.stringify(params)]);
    await client.query(`UPDATE users SET membership_plan = $2, membership_expires_at = $3, updated_at = now() WHERE id = $1`, [payment.user_id, payment.plan, expiresAt]);
  });
}

function getConfiguredMpay() {
  const settings = getMpayConfig();
  if (!settings.enabled || !settings.pid || !settings.secret) throw new AppError(503, "MPAY_NOT_CONFIGURED", "MPay 支付尚未配置");
  return settings;
}

function parseMpayAmountToCents(value: string): number | null {
  const match = value.trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

function normalizeNotifyParams(body: unknown): Record<string, string> {
  if (!body || typeof body !== "object") return {};
  return Object.fromEntries(Object.entries(body).map(([key, value]) => [key, Array.isArray(value) ? String(value[0] ?? "") : String(value ?? "")]));
}

function toPaymentStatus(row: any) {
  const rule = planRules[row.plan as PlanCode];
  return { id: row.id, plan: row.plan, planLabel: rule?.label ?? row.plan, amountCents: row.amount_cents, amount: formatAmount(row.amount_cents), status: row.status, outTradeNo: row.out_trade_no, alipayTradeNo: row.alipay_trade_no, paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null, createdAt: new Date(row.created_at).toISOString() };
}

function formatAmount(cents: number) { return (cents / 100).toFixed(2); }

async function renderPaymentReturn(query: Record<string, unknown>, reply: { type: (value: string) => { send: (value: string) => unknown } }) {
  const outTradeNo = typeof query.out_trade_no === "string" ? query.out_trade_no : "";
  const result = outTradeNo ? await pool.query(`SELECT status FROM membership_payment_orders WHERE out_trade_no = $1`, [outTradeNo]) : { rows: [] };
  const message = result.rows[0]?.status === "paid" ? "支付成功，会员权益已处理。" : "支付结果正在确认，请返回软件刷新会员状态。";
  return reply.type("text/html; charset=utf-8").send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ozon SJSQ 支付结果</title></head><body style="font-family:system-ui,sans-serif;padding:48px;line-height:1.7"><h1>Ozon SJSQ</h1><p>${escapeHtml(message)}</p><p>请关闭此页面，返回软件查看会员状态。</p></body></html>`);
}

function escapeHtml(value: string) { return value.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character] ?? character); }

