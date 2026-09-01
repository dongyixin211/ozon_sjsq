import { Check, Clock3, ExternalLink, KeyRound, LogIn, QrCode, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { AppSettings, CloudUser } from "@shared/types";
import { api } from "../../lib/api";
import { CLOUD_AUTH_CHANGED_EVENT, clearCloudToken, createCloudClient, getCloudToken, setCloudToken, type AlipayPlan, type AlipayPaymentStatus, type MembershipPlanCode } from "../../lib/cloudApi";

interface Props { settings: AppSettings; }
type AuthMode = "login" | "register";

const fallbackPlans: AlipayPlan[] = [
  { code: "monthly", label: "月卡", days: 31, amountCents: 6900, amount: "69.00" },
  { code: "quarterly", label: "季卡", days: 92, amountCents: 17900, amount: "179.00" },
  { code: "yearly", label: "年卡", days: 365, amountCents: 66900, amount: "669.00" },
];

export function LicensePage({ settings }: Props) {
  const client = useMemo(() => createCloudClient(settings.cloudApiBaseUrl), [settings.cloudApiBaseUrl]);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [redeemKey, setRedeemKey] = useState("");
  const [user, setUser] = useState<CloudUser | null>(null);
  const [plans, setPlans] = useState<AlipayPlan[]>(fallbackPlans);
  const [pendingPaymentId, setPendingPaymentId] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<AlipayPaymentStatus | null>(null);
  const [paymentHistory, setPaymentHistory] = useState<AlipayPaymentStatus[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const signedIn = Boolean(getCloudToken());

  const refreshPaymentHistory = async () => {
    const result = await client.listAlipayPaymentHistory();
    setPaymentHistory(result.payments);
  };

  useEffect(() => {
    if (!signedIn) return;
    refreshMe().catch((error) => setMessage(readableError(error)));
    client.getAlipayPlans().then((result) => setPlans(result.plans)).catch(() => undefined);
    refreshPaymentHistory().catch(() => undefined);
  }, [signedIn, client]);

  useEffect(() => {
    if (!signedIn) return undefined;
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refreshPaymentHistory().catch(() => undefined);
    };
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [signedIn, client]);

  const refreshMe = async () => { const result = await client.me(); setUser(result.user); window.dispatchEvent(new Event(CLOUD_AUTH_CHANGED_EVENT)); };

  const submitAuth = async () => {
    if (!phone.trim() || !password.trim()) { setMessage("请填写手机号和密码。"); return; }
    setLoading(true); setMessage("");
    try {
      const deviceFingerprint = await api.getDeviceFingerprint();
      const payload = { phone: phone.trim(), password, deviceFingerprint, deviceName: window.navigator.platform || "Ozon SJSQ" };
      const result = authMode === "login" ? await client.login(payload) : await client.register(payload);
      setCloudToken(result.token); setUser(result.user); setMessage(authMode === "login" ? "登录成功。" : "注册成功。");
    } catch (error) { setMessage(readableError(error)); } finally { setLoading(false); }
  };

  const startPayment = async (plan: MembershipPlanCode) => {
    setLoading(true); setMessage("");
    try {
      const result = await client.createAlipayPayment(plan);
      setPendingPaymentId(result.paymentId);
      setPaymentStatus({ id: result.paymentId, plan: result.plan, planLabel: result.planLabel, amountCents: result.amountCents, amount: result.amount, status: "pending", outTradeNo: result.outTradeNo, alipayTradeNo: null, paidAt: null, createdAt: new Date().toISOString() });
      await api.openUrl(result.payUrl);
      setMessage(`已打开支付收银台，请扫码支付 ¥${result.amount}，支付完成后点击刷新状态。`);
    } catch (error) { setMessage(readableError(error)); } finally { setLoading(false); }
  };

  const refreshPaymentStatus = async () => {
    if (!pendingPaymentId) return;
    setLoading(true);
    try {
      const result = await client.getAlipayPaymentStatus(pendingPaymentId);
      setPaymentStatus(result.payment);
      if (result.payment.status === "paid") { await refreshMe(); await refreshPaymentHistory(); setMessage(`支付成功，${result.payment.planLabel}已开通。`); }
      else setMessage("暂未收到支付成功通知，请确认已完成支付后稍候再刷新。");
      const history = await client.listAlipayPaymentHistory(); setPaymentHistory(history.payments);
    } catch (error) { setMessage(readableError(error)); } finally { setLoading(false); }
  };

  const redeem = async () => {
    if (!redeemKey.trim()) { setMessage("请先填写兑换密钥。"); return; }
    setLoading(true); setMessage("");
    try { const result = await client.redeemLicense(redeemKey.trim()); await refreshMe(); setRedeemKey(""); setMessage(`兑换成功，会员到期时间：${formatDate(result.membership.expiresAt)}。`); }
    catch (error) { setMessage(readableError(error)); } finally { setLoading(false); }
  };

  const changePassword = async () => {
    if (newPassword.length < 6) { setMessage("新密码至少需要 6 位"); return; }
    if (newPassword !== confirmPassword) { setMessage("两次输入的新密码不一致"); return; }
    setLoading(true); setMessage("");
    try {
      await client.changePassword({ currentPassword, newPassword });
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      clearCloudToken(); setUser(null);
      setMessage("密码修改成功，请使用新密码重新登录");
    } catch (error) { setMessage(readableError(error)); } finally { setLoading(false); }
  };

  return (
    <div className="content-grid membership-page">
      {message ? <section className={`panel membership-message ${isErrorMessage(message) ? "is-error" : ""}`}><span>{message}</span></section> : null}
      {!signedIn ? <section className="panel membership-auth-panel">
        <div className="membership-hero"><div className="membership-eyebrow"><Sparkles size={15} /> Ozon SJSQ 会员服务</div><h2>登录后选择适合你的会员方案</h2><p>扫码支付自动开通会员，也可以继续使用兑换密钥。</p></div>
        <div className="tabs"><button className={authMode === "login" ? "tab active" : "tab"} onClick={() => setAuthMode("login")}>登录</button><button className={authMode === "register" ? "tab active" : "tab"} onClick={() => setAuthMode("register")}>注册</button></div>
        <div className="form-grid membership-auth-form"><div className="field"><label>手机号</label><input value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="username" /></div><div className="field"><label>密码</label><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" /></div></div>
        {authMode === "login" ? <p className="muted">忘记密码请联系管理员重置，默认重置密码为 123456。</p> : null}
        <div className="toolbar membership-auth-actions"><button className="primary-button" disabled={loading} onClick={submitAuth}><LogIn size={15} /> {authMode === "login" ? "登录" : "注册并登录"}</button></div>
      </section> : <>
        <section className="panel membership-status-panel"><div className="panel-header"><div><div className="membership-eyebrow"><ShieldCheck size={15} /> 当前账户</div><h2>会员中心</h2></div><button className="secondary-button" onClick={() => { clearCloudToken(); setUser(null); setMessage("已退出账号。"); }}>退出登录</button></div><div className="membership-status-grid"><div><span>账号</span><strong>{user?.phone ?? "已登录"}</strong></div><div><span>当前方案</span><strong>{membershipLabel(user)}</strong></div><div><span>到期时间</span><strong>{user?.membershipExpiresAt ? formatDate(user.membershipExpiresAt) : "未开通"}</strong></div></div></section>
                 <section className="panel membership-password-panel"><div className="panel-header"><div><div className="membership-eyebrow"><ShieldCheck size={15} /> 账号安全</div><h2>修改密码</h2></div></div><div className="form-grid"><div className="field"><label>当前密码</label><input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" /></div><div className="field"><label>新密码</label><input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" /></div><div className="field"><label>确认新密码</label><input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" /></div></div><div className="toolbar"><button className="primary-button" disabled={loading || !currentPassword || !newPassword || !confirmPassword} onClick={changePassword}>保存新密码</button></div><p className="muted">修改成功后需要重新登录；当前暂未接入短信找回密码。</p></section>
<section className="panel membership-plans-panel"><div className="panel-header membership-section-header"><div><div className="membership-eyebrow"><QrCode size={15} /> 扫码订阅</div><h2>选择会员方案</h2><p className="muted">支付成功后自动延长会员有效期，已有会员从当前到期时间顺延。</p></div><span className="membership-secure-badge"><ShieldCheck size={14} /> 安全支付</span></div><div className="membership-plan-grid">{plans.map((plan) => <PlanCard key={plan.code} plan={plan} loading={loading} active={paymentStatus?.plan === plan.code && paymentStatus.status === "pending"} onPay={startPayment} />)}</div>{paymentStatus ? <div className={`membership-payment-status ${paymentStatus.status === "paid" ? "is-paid" : ""}`}><div><Clock3 size={16} /><span>最近订单：{paymentStatus.planLabel} · ¥{paymentStatus.amount} · {paymentStatus.status === "paid" ? "已支付" : "等待支付"}</span></div>{paymentStatus.status !== "paid" ? <button className="secondary-button" disabled={loading} onClick={refreshPaymentStatus}><RefreshCw size={14} className={loading ? "spin-icon" : undefined} /> 刷新支付状态</button> : null}</div> : null}</section>
        <section className="panel membership-tools-panel"><div className="membership-tool-block"><div className="membership-tool-heading"><KeyRound size={17} /><div><h3>兑换密钥</h3><p className="muted">已有授权密钥仍可正常兑换，和扫码支付互不冲突。</p></div></div><div className="license-redeem-row"><div className="field"><label>兑换密钥</label><input value={redeemKey} onChange={(event) => setRedeemKey(event.target.value)} placeholder="OSJ-..." /></div><button className="primary-button" disabled={loading} onClick={redeem}><KeyRound size={15} /> 兑换</button></div></div><div className="membership-tool-block"><div className="membership-tool-heading"><ExternalLink size={17} /><div><div className="membership-tool-title-row"><h3>充值记录</h3><button className="icon-button" type="button" disabled={loading} onClick={() => refreshPaymentHistory().catch((error) => setMessage(readableError(error)))} title="刷新充值记录" aria-label="刷新充值记录"><RefreshCw size={14} className={loading ? "spin-icon" : undefined} /></button></div><p className="muted">查看最近的 MPay 会员支付订单。</p></div></div><div className="membership-history-list">{paymentHistory.length ? paymentHistory.slice(0, 5).map((payment) => <div className="membership-history-item" key={payment.id}><span>{payment.planLabel}</span><strong>¥{payment.amount}</strong><em className={`payment-state ${payment.status}`}>{payment.status === "paid" ? "已支付" : payment.status === "pending" ? "待支付" : payment.status}</em><small>{formatDate(payment.paidAt ?? payment.createdAt)}</small></div>) : <p className="muted">暂无充值记录</p>}</div></div></section>
      </>}
      <section className="panel membership-security-note"><div className="status-row"><ShieldCheck size={18} className="ok-icon" /><strong>支付与账号安全</strong></div><p className="muted">支付成功由服务器回调确认后才会开通会员；兑换密钥功能继续保留。</p></section>
    </div>
  );
}

function PlanCard({ plan, loading, active, onPay }: { plan: AlipayPlan; loading: boolean; active: boolean; onPay: (plan: MembershipPlanCode) => void }) {
  const featured = plan.code === "quarterly";
  const presentation = getPlanPresentation(plan.code);
  const dailyAmount = (plan.amountCents / plan.days / 100).toFixed(2);
  return <article className={`membership-plan-card is-${presentation.tone} ${featured ? "is-featured" : ""}`}><div className="membership-plan-top"><span className="membership-plan-icon">{featured ? <Sparkles size={18} /> : <QrCode size={18} />}</span>{presentation.badge ? <span className="membership-plan-badge">{presentation.badge}</span> : null}</div><div className="membership-plan-heading"><div><h3>{plan.label}</h3><p className="membership-plan-subtitle">{presentation.subtitle}</p></div><span className="membership-plan-days">{plan.days}天</span></div><div className="membership-plan-price"><span>¥</span><strong>{plan.amount.split(".")[0]}</strong><small>.{plan.amount.split(".")[1]}</small></div><p className="membership-plan-daily">每天约 ¥{dailyAmount}</p><ul><li><Check size={14} /> 全部云端功能</li><li><Check size={14} /> 支付成功自动开通</li></ul><button className={featured ? "primary-button" : "secondary-button"} disabled={loading} onClick={() => onPay(plan.code)}>{active ? "等待支付通知" : "扫码购买"}</button></article>;
}

export function getPlanPresentation(code: MembershipPlanCode) {
  if (code === "quarterly") return { tone: "popular", badge: "最受欢迎", subtitle: "平衡价格与权益" } as const;
  if (code === "yearly") return { tone: "value", badge: "长期更划算", subtitle: "全年使用更省心" } as const;
  return { tone: "starter", badge: null, subtitle: "灵活体验会员权益" } as const;
}

function membershipLabel(user: CloudUser | null) { if (!user?.membershipExpiresAt) return "未开通"; return new Date(user.membershipExpiresAt).getTime() > Date.now() ? planLabel(user.membershipPlan) : "已过期"; }
function planLabel(plan?: string | null) { return plan === "monthly" ? "月卡" : plan === "quarterly" ? "季卡" : plan === "yearly" ? "年卡" : "会员"; }
function formatDate(value: string) { return new Date(value).toLocaleString("zh-CN"); }
function readableError(error: unknown) { return (error instanceof Error ? error.message : String(error)).replace(/^Error:\s*/, ""); }
function isErrorMessage(message: string) { return /失败|错误|异常|不存在|未配置/.test(message); }
