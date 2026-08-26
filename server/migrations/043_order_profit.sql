CREATE TABLE IF NOT EXISTS shop_category_costs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop_id UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  unit_cost NUMERIC(14, 4) NOT NULL CHECK (unit_cost >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, shop_id, category)
);

CREATE INDEX IF NOT EXISTS shop_category_costs_lookup_idx
  ON shop_category_costs(user_id, shop_id, category);

ALTER TABLE order_postings ADD COLUMN IF NOT EXISTS product_cost NUMERIC(14, 2);
ALTER TABLE order_postings ADD COLUMN IF NOT EXISTS finance_fees NUMERIC(14, 2);
ALTER TABLE order_postings ADD COLUMN IF NOT EXISTS finance_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE order_postings ADD COLUMN IF NOT EXISTS estimated_gross_profit NUMERIC(14, 2);
ALTER TABLE order_postings ADD COLUMN IF NOT EXISTS actual_profit NUMERIC(14, 2);
ALTER TABLE order_postings ADD COLUMN IF NOT EXISTS profit_rate NUMERIC(14, 6);
