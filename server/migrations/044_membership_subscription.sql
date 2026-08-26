CREATE TABLE IF NOT EXISTS membership_payment_orders (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL,
  out_trade_no TEXT NOT NULL UNIQUE,
  alipay_trade_no TEXT UNIQUE,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  notify_payload JSONB,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT membership_payment_orders_plan_check CHECK (plan IN ('monthly', 'quarterly', 'yearly')),
  CONSTRAINT membership_payment_orders_amount_check CHECK (amount_cents > 0),
  CONSTRAINT membership_payment_orders_status_check CHECK (status IN ('pending', 'paid', 'closed', 'failed', 'refunded'))
);

CREATE INDEX IF NOT EXISTS membership_payment_orders_user_idx
  ON membership_payment_orders(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS membership_payment_orders_status_idx
  ON membership_payment_orders(status, created_at DESC);

INSERT INTO feature_flags (key, label, module, description, default_roles, sort_order)
VALUES (
  'membership.subscription',
  '会员订阅',
  '会员',
  '管理员和测试用户购买会员订阅',
  ARRAY['beta', 'admin'],
  20
)
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  module = EXCLUDED.module,
  description = EXCLUDED.description,
  default_roles = EXCLUDED.default_roles,
  is_active = true,
  sort_order = EXCLUDED.sort_order;
