# 订单利润 Implementation Plan

> **For agentic workers:** Implement this plan task-by-task with tests before production changes.

**Goal:** Add shop-specific category costs, Ozon finance fee synchronization, order profit calculation, homepage profit cards, and admin user profit statistics without publishing automatically.

**Architecture:** Store default cost by shop and category, snapshot matched cost onto each order posting during sync, and separately sync Ozon financial transactions by posting number. Expose estimated gross profit immediately and actual profit after finance fees are available. Reuse existing local order, cloud order, homepage, and admin statistics flows.

**Tech Stack:** React/TypeScript, Rust/Tauri local database, Fastify/PostgreSQL, Ozon Seller API, Vitest, Rust unit tests.

## Global Constraints

- Costs are scoped to `shop + category`; no per-SKU manual setup is required.
- Historical order profit uses the cost and fee snapshot stored at synchronization time.
- Missing cost or finance data is explicitly marked pending/unknown, never treated as zero.
- Do not publish, bump the release version, upload OSS, or update production manifests without explicit user confirmation.

---

### Task 1: Define profit data contracts and calculations

**Files:**
- Modify: `packages/shared/src/types.ts`
- Create/modify: `src/features/orders/orderProfitUtils.ts`
- Test: `src/features/orders/orderProfitUtils.test.ts`

- [ ] Write failing tests for shop/category cost matching, missing cost, gross profit, finance fee aggregation, and profit percentage.
- [ ] Run the focused Vitest file and confirm failure.
- [ ] Add minimal shared fields for cost, fees, profit, and finance status to order rows and admin summaries.
- [ ] Implement pure calculation helpers with decimal-safe number handling.
- [ ] Run focused tests and confirm pass.

### Task 2: Add shop-category cost persistence

**Files:**
- Create: `server/migrations/034_shop_category_costs.sql`
- Modify: `server/src/routes/shop-routes.ts` or the existing maintenance configuration route
- Modify: `packages/shared/src/types.ts`
- Test: server route/unit test adjacent to existing route tests

- [ ] Write failing tests for saving, updating, listing, and resolving a cost by shop and category.
- [ ] Add a unique shop/category cost table with timestamps and non-negative numeric validation.
- [ ] Expose authenticated read/write endpoints used by the existing activity-rule screen.
- [ ] Keep cost persistence independent from activity activation and activity price changes.
- [ ] Run migration and focused server tests locally.

### Task 3: Add cost input to the activity-rule screen

**Files:**
- Modify: `src/features/ozon/OzonPage.tsx`
- Modify: `src/features/ozon/actionUtils.ts` if shared normalization is needed
- Test: `src/features/ozon/OzonPage.test.tsx` and/or `src/features/ozon/actionUtils.test.ts`

- [ ] Add a shop-specific default cost input beside each category activity rule.
- [ ] Validate empty/negative/non-numeric values and preserve existing activity rule behavior.
- [ ] Save the cost independently when the rule is saved.
- [ ] Show a clear “未设置成本” state for categories without a cost.
- [ ] Run focused Ozon page tests.

### Task 4: Snapshot category cost and finance fields during cloud order sync

**Files:**
- Modify: `server/migrations/025_cloud_orders_and_gallery_capacity.sql` or a new migration
- Modify: `server/src/routes/order-routes.ts`
- Modify: `src-tauri/src/core/models.rs`
- Modify: `src-tauri/src/core/db.rs`
- Modify: `src-tauri/src/core/ozon.rs`
- Test: order route tests and Rust order mapping tests

- [ ] Write failing tests for matching a synced order to the shop/category cost and preserving the original snapshot on later resync.
- [ ] Add order snapshot columns for unit cost, product cost total, finance status, fee total, and actual profit.
- [ ] Resolve category and cost per order product where possible; mark unmatched items explicitly.
- [ ] Ensure upserts do not overwrite an existing historical cost snapshot merely because the default changed.
- [ ] Run focused server and Rust tests.

### Task 5: Integrate Ozon finance API synchronization

**Files:**
- Modify: `src-tauri/src/core/ozon.rs`
- Modify: `src-tauri/src/core/commands.rs`
- Modify: `src-tauri/src/core/db.rs`
- Modify: `src/features/orders/OrdersPage.tsx`
- Test: Ozon finance parsing and order profit integration tests

- [ ] Write failing tests for parsing transaction totals and aggregating fees by posting number.
- [ ] Call Ozon finance transaction endpoints using the existing shop credentials and date/order filters.
- [ ] Match fees by `posting_number`, persist fee snapshots, and keep finance status pending when Ozon has not finalized them.
- [ ] Recalculate actual profit only when finance data is available.
- [ ] Add a manual/automatic finance refresh path to the existing order sync flow.
- [ ] Run focused frontend, Rust, and server tests.

### Task 6: Show profit in orders and homepage

**Files:**
- Modify: `src/features/orders/OrdersPage.tsx`
- Modify: `src/features/dashboard/DashboardPage.tsx`
- Modify: `src/features/dashboard/DashboardPage.test.tsx`
- Modify: `src/features/orders/OrdersPage.test.tsx`

- [ ] Write failing UI tests for profit columns, pending states, and period summary cards.
- [ ] Add sales, product cost, Ozon fees, estimated gross profit, actual profit, and profit rate to order rows.
- [ ] Add homepage cards using the existing today/period order data source.
- [ ] Display “待同步费用” and “未设置成本” instead of zero-based misleading profit.
- [ ] Run focused UI tests.

### Task 7: Sync and display admin user profit statistics

**Files:**
- Modify: `server/src/routes/admin-routes.ts`
- Modify: `server/src/public/admin.html`
- Modify: `src/lib/cloudApi.ts` if payload types require changes
- Test: `server/src/admin-ui.test.ts` and admin route tests

- [ ] Write failing tests for user order count, sales, cost, fees, profit, and missing-data counts over today/7-day/30-day/year filters.
- [ ] Extend admin aggregate SQL using stored order snapshots and explicit pending counts.
- [ ] Add Chinese table headers and profit columns to the user order ranking.
- [ ] Keep date filter selection consistent with existing sales/order statistics.
- [ ] Run server tests and admin UI tests.

### Task 8: Full local verification and handoff

**Files:**
- Modify: documentation only if required by implementation

- [ ] Run `npm test`.
- [ ] Run `npm run build` and `npm run build:web`.
- [ ] Run `npm run check` in `server`.
- [ ] Run `cargo test --manifest-path src-tauri/Cargo.toml --lib`.
- [ ] Review the diff for unrelated changes.
- [ ] Report that the feature is locally verified and wait for explicit release confirmation.