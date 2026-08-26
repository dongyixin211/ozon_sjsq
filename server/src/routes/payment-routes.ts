import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireMembershipSubscription } from "../auth.js";
import { buildAlipayPagePayUrl, formatAmount, getAlipayConfig, loadAlipayKeys, parseAlipayAmountToCents, verifyAlipayParams } from "../alipay.js";
import { planRules, type PlanCode } from "../config.js";
import { pool, withTransaction } from "../db.js";
import { AppError } from "../errors.js";
import { newId } from "../security.js";

const createPaymentSchema = z.object({
  plan: z.enum(["monthly", "quarterly", "yearly"]),
});

const paymentIdSchema = z.object({
  paymentId: z.string().uuid(),
});

export async function paymentRoutes(app: FastifyInstance) {
  app.get("/payments/alipay/plans", { preHandler: [requireAuth, requireMembershipSubscription] }, async () => ({
    ok: true,
    plans: Object.entries(planRules).map(([code, rule]) => ({
      code,
      label: rule.label,
      days: rule.days,
      amountCents: rule.priceCents,
      amount: formatAmount(rule.priceCents),
    })),
  }));

  app.post("/payments/alipay/create", { preHandler: [requireAuth, requireMembershipSubscription] }, async (request) => {
    const body = createPaymentSchema.parse(request.body);
    const rule = planRules[body.plan];
    const alipay = getConfiguredAlipay();
    const keys = await loadConfiguredAlipayKeys();
    const paymentId = newId();
    const outTradeNo = `OSJ${Date.now()}${paymentId.replaceAll("-", "").slice(0, 20)}`;

    const payUrl = buildAlipayPagePayUrl({
      appId: alipay.appId,
      gateway: alipay.gateway,
      notifyUrl: alipay.notifyUrl,
      returnUrl: alipay.returnUrl,
      outTradeNo,
      subject: `Ozon SJSQ ${rule.label}`,
      totalAmountCents: rule.priceCents,
      privateKey: keys.privateKey,
    });

    await pool.query(
      `
      INSERT INTO membership_payment_orders (id, user_id, plan, out_trade_no, amount_cents)
      VALUES ($1, $2, $3, $4, $5)
      `,
      [paymentId, request.currentUser!.id, body.plan, outTradeNo, rule.priceCents],
    );

    return {
      ok: true,
      paymentId,
      outTradeNo,
      plan: body.plan,
      planLabel: rule.label,
      amountCents: rule.priceCents,
      amount: formatAmount(rule.priceCents),
      payUrl,
    };
  });

  app.get("/payments/alipay/history", { preHandler: [requireAuth, requireMembershipSubscription] }, async (request) => {
    const result = await pool.query(`SELECT id, plan, amount_cents, status, out_trade_no, alipay_trade_no, paid_at, created_at FROM membership_payment_orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`, [request.currentUser!.id]);
    return { ok: true, payments: result.rows.map((row) => { const rule = planRules[row.plan as PlanCode]; return { id: row.id, plan: row.plan, planLabel: rule?.label ?? row.plan, amountCents: row.amount_cents, amount: formatAmount(row.amount_cents), status: row.status, outTradeNo: row.out_trade_no, alipayTradeNo: row.alipay_trade_no, paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null, createdAt: new Date(row.created_at).toISOString() }; }) };
  });

  app.get("/payments/:paymentId/status", { preHandler: [requireAuth, requireMembershipSubscription] }, async (request) => {
    const { paymentId } = paymentIdSchema.parse(request.params);
    const result = await pool.query(
      `
      SELECT id, plan, amount_cents, status, out_trade_no, alipay_trade_no, paid_at, created_at
      FROM membership_payment_orders
      WHERE id = $1 AND user_id = $2
      `,
      [paymentId, request.currentUser!.id],
    );
    const row = result.rows[0];
    if (!row) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "支付订单不存在");
    }
    const rule = planRules[row.plan as PlanCode];
    return {
      ok: true,
      payment: {
        id: row.id,
        plan: row.plan,
        planLabel: rule?.label ?? row.plan,
        amountCents: row.amount_cents,
        amount: formatAmount(row.amount_cents),
        status: row.status,
        outTradeNo: row.out_trade_no,
        alipayTradeNo: row.alipay_trade_no,
        paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
        createdAt: new Date(row.created_at).toISOString(),
      },
    };
  });

  app.post("/payments/alipay/notify", async (request, reply) => {
    const params = normalizeNotifyParams(request.body);
    try {
      await processAlipayNotification(params);
      return reply.type("text/plain; charset=utf-8").send("success");
    } catch (error) {
      request.log.warn({ error: error instanceof Error ? error.message : String(error) }, "支付宝异步通知处理失败");
      return reply.type("text/plain; charset=utf-8").send("fail");
    }
  });

  app.get("/payments/alipay/return", async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    const outTradeNo = typeof query.out_trade_no === "string" ? query.out_trade_no : "";
    const result = outTradeNo
      ? await pool.query(
        `SELECT plan, amount_cents, status FROM membership_payment_orders WHERE out_trade_no = $1`,
        [outTradeNo],
      )
      : { rows: [] };
    const row = result.rows[0];
    const status = row?.status === "paid" ? "支付成功，会员权益已处理。" : "支付结果正在确认，请返回软件刷新会员状态。";
    return reply.type("text/html; charset=utf-8").send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ozon SJSQ 支付结果</title></head><body style="font-family:system-ui,sans-serif;padding:48px;line-height:1.7"><h1>Ozon SJSQ</h1><p>${escapeHtml(status)}</p><p>请关闭此页面，回到软件查看会员状态。</p></body></html>`);
  });
}

async function processAlipayNotification(params: Record<string, string>) {
  const alipay = getConfiguredAlipay();
  const keys = await loadConfiguredAlipayKeys();
  if (!verifyAlipayParams(params, keys.publicKey)) {
    throw new Error("支付宝通知签名校验失败");
  }
  if (params.app_id !== alipay.appId) {
    throw new Error("支付宝应用 ID 不匹配");
  }
  if (alipay.sellerId && params.seller_id !== alipay.sellerId) {
    throw new Error("支付宝商户 ID 不匹配");
  }

  const outTradeNo = params.out_trade_no;
  const tradeNo = params.trade_no;
  const amountCents = parseAlipayAmountToCents(params.total_amount ?? "");
  if (!outTradeNo || !tradeNo || amountCents === null) {
    throw new Error("支付宝通知缺少订单或金额");
  }
  if (params.trade_status !== "TRADE_SUCCESS" && params.trade_status !== "TRADE_FINISHED") {
    return;
  }

  await withTransaction(async (client) => {
    const paymentResult = await client.query(
      `SELECT id, user_id, plan, amount_cents, status FROM membership_payment_orders WHERE out_trade_no = $1 FOR UPDATE`,
      [outTradeNo],
    );
    const payment = paymentResult.rows[0];
    if (!payment) throw new Error("支付宝通知对应的本地订单不存在");
    if (payment.amount_cents !== amountCents) throw new Error("支付宝通知金额与本地订单不一致");
    if (payment.status === "paid") return;
    if (payment.status !== "pending") throw new Error("本地支付订单状态不允许入账");

    const rule = planRules[payment.plan as PlanCode];
    if (!rule) throw new Error("本地支付订单套餐无效");
    const userResult = await client.query(
      `SELECT membership_expires_at FROM users WHERE id = $1 FOR UPDATE`,
      [payment.user_id],
    );
    const user = userResult.rows[0];
    if (!user) throw new Error("支付订单用户不存在");
    const currentExpiry = user.membership_expires_at ? new Date(user.membership_expires_at).getTime() : 0;
    const expiresAt = new Date(Math.max(Date.now(), currentExpiry) + rule.days * 24 * 60 * 60 * 1000);

    await client.query(
      `
      UPDATE membership_payment_orders
      SET status = 'paid', alipay_trade_no = $2, notify_payload = $3::jsonb, paid_at = now(), updated_at = now()
      WHERE id = $1
      `,
      [payment.id, tradeNo, JSON.stringify(params)],
    );
    await client.query(
      `
      UPDATE users
      SET membership_plan = $2, membership_expires_at = $3, updated_at = now()
      WHERE id = $1
      `,
      [payment.user_id, payment.plan, expiresAt],
    );
  });
}

function getConfiguredAlipay() {
  const settings = getAlipayConfig();
  if (!settings.enabled || !settings.appId) {
    throw new AppError(503, "ALIPAY_NOT_CONFIGURED", "支付宝支付尚未配置");
  }
  return settings;
}

async function loadConfiguredAlipayKeys() {
  try {
    return await loadAlipayKeys();
  } catch {
    throw new AppError(503, "ALIPAY_KEYS_NOT_CONFIGURED", "支付宝密钥尚未配置");
  }
}

function normalizeNotifyParams(body: unknown): Record<string, string> {
  if (!body || typeof body !== "object") return {};
  return Object.fromEntries(
    Object.entries(body).map(([key, value]) => [key, Array.isArray(value) ? String(value[0] ?? "") : String(value ?? "")]),
  );
}

function escapeHtml(value: string) {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character] ?? character);
}
