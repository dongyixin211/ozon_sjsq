# Ozon 活动价格监测与异常活动清理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend the existing store maintenance loop so configured activity prices are restored when possible, failed restorations remove only the affected product, and products in unconfigured activities are removed safely.

**Architecture:** Keep the existing `ListingMaintenanceRequest` and `action_configs` contract. Add small pure decision/parsing helpers in `listing_maintenance.rs`, reuse the existing Ozon action list/product/activate/deactivate methods, and run activity protection before the current auto-join step. No new UI or cloud configuration is introduced.

**Tech Stack:** Rust, Tauri, Ozon Seller API, `serde_json`, Cargo unit tests.

## Global Constraints

- Do not modify or stage unrelated existing worktree changes.
- Do not clean activities when there are no valid configured activity rules.
- A failed price restoration cancels only the affected product in that activity.
- Normalize monetary strings before comparison.
- Keep processing other activities and maintenance tasks after an individual failure.
- Do not commit changes unless explicitly requested.

---

### Task 1: Add failing activity-protection decision tests

**Files:**
- Modify: `src-tauri/src/core/listing_maintenance.rs` test module near existing helper tests

**Interfaces:**
- Add pure helpers with stable signatures:
  - `normalize_money(value: &str) -> Option<String>`
  - `activity_price_needs_restore(current: Option<&Value>, target: &str) -> bool`
  - `configured_action_ids(configs: &[ListingMaintenanceActionConfig]) -> HashSet<i64>`
  - `action_product_id(item: &Value) -> Option<i64>` remains the existing extractor and is reused.

- [ ] **Step 1: Write tests for monetary equivalence and mismatch**

```rust
#[test]
fn activity_price_comparison_normalizes_decimal_strings() {
    assert!(!activity_price_needs_restore(Some(&json!("800.00")), "800"));
    assert!(activity_price_needs_restore(Some(&json!("799.99")), "800"));
    assert!(activity_price_needs_restore(None, "800"));
}
```

- [ ] **Step 2: Write tests for valid configured activity IDs**

```rust
#[test]
fn configured_action_ids_ignore_incomplete_rules_and_deduplicate() {
    let configs = vec![
        ListingMaintenanceActionConfig { category_id: 1, category_name: None, action_id: 10, action_title: None, action_price: "800".into(), action_stock: 1 },
        ListingMaintenanceActionConfig { category_id: 2, category_name: None, action_id: 10, action_title: None, action_price: "801".into(), action_stock: 1 },
        ListingMaintenanceActionConfig { category_id: 3, category_name: None, action_id: 0, action_title: None, action_price: "800".into(), action_stock: 1 },
    ];
    assert_eq!(configured_action_ids(&configs), HashSet::from([10]));
}
```

- [ ] **Step 3: Run the focused Rust tests and confirm the new tests fail**

Run: `cargo test --manifest-path src-tauri/Cargo.toml listing_maintenance --lib`
Expected: FAIL because the new helpers are not implemented yet.

### Task 2: Implement activity price decision and response extraction

**Files:**
- Modify: `src-tauri/src/core/listing_maintenance.rs`

**Interfaces:**
- `normalize_money` accepts scalar JSON/string representations after conversion by the caller and returns a canonical decimal string without insignificant trailing zeros.
- `activity_price_needs_restore` checks common activity-price fields in this order: `action_price`, `actionPrice`, `price`, `marketing_seller_price`; missing price is treated as needing restoration.
- `configured_action_ids` includes only rules with positive category/action IDs, non-empty prices, and positive stock.
- Add `action_product_price(item: &Value) -> Option<&Value>` and `action_last_id(data: &Value) -> Option<String>` only if existing generic extractors cannot cover the response shape.

- [ ] **Step 1: Implement the smallest helpers to satisfy Task 1 tests**

Use existing `serde_json::Value`, `scalar_text`, `money_number`, and `extract_items` helpers where possible; do not add a new abstraction layer.

- [ ] **Step 2: Add tests for nested product responses and duplicate product IDs**

```rust
#[test]
fn activity_product_price_reads_nested_price_fields() {
    let item = json!({ "product": { "marketing_seller_price": "800.00", "product_id": "123" } });
    assert_eq!(action_product_id(&item), Some(123));
    assert!(!activity_price_needs_restore(item.pointer("/product/marketing_seller_price"), "800"));
}
```

- [ ] **Step 3: Run the focused tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml listing_maintenance --lib`
Expected: PASS for all activity decision and extraction tests.

### Task 3: Add activity protection execution

**Files:**
- Modify: `src-tauri/src/core/listing_maintenance.rs`
- Modify: `src-tauri/src/core/ozon.rs` only if a missing thin API wrapper is required

**Interfaces:**
- Add `protect_configured_activities(jobs: &JobRegistry, job_id: &str, client: &OzonSellerClient, shop_name: &str, request: &ListingMaintenanceRequest) -> Result<usize>`.
- Add a per-activity helper that accepts one `ListingMaintenanceActionConfig`, reads all participating products page by page, and returns successful action count.
- For configured activities, submit one-product payloads using the configured `action_price` and existing `action_stock`; if activation/update returns an error, call `deactivate_action_products(action_id, vec![product_id])` and log the fallback.
- For unconfigured activities, call `deactivate_action_products` in chunks of at most 100 product IDs, deduplicated per activity.
- Never call protection when no valid rules exist.

- [ ] **Step 1: Add a unit-level action plan test before wiring network calls**

```rust
#[test]
fn failed_restore_falls_back_to_single_product_deactivation() {
    let decision = activity_recovery_decision(Some(&json!("799")), "800", true);
    assert_eq!(decision, ActivityRecoveryDecision::DeactivateProduct);
}
```

- [ ] **Step 2: Run the new test and verify it fails**

Run: `cargo test --manifest-path src-tauri/Cargo.toml listing_maintenance::tests::failed_restore_falls_back_to_single_product_deactivation --lib`
Expected: FAIL before the decision enum/helper exists.

- [ ] **Step 3: Implement the minimal execution flow**

Process action IDs from `list_actions`; for each action, parse its ID and participant pages. Match a configured action to its rule; for each participant, first compare price and only submit an update when needed. On update failure, attempt single-product deactivation and preserve the original error in the log if deactivation also fails.

- [ ] **Step 4: Add tests for no-rule safety, unconfigured action cleanup, and batching**

Cover empty valid-rule sets, action IDs outside the configured set, duplicate product IDs, and a final partial batch below 100.

- [ ] **Step 5: Run focused tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml listing_maintenance --lib`
Expected: PASS.

### Task 4: Integrate protection into maintenance and validate regressions

**Files:**
- Modify: `src-tauri/src/core/listing_maintenance.rs`
- Modify: `src-tauri/src/core/commands.rs` only if request validation must allow the protection-only path while preserving existing validation

- [ ] **Step 1: Add the protection call before auto-join**

Call protection after cancellation checks and before `add_action_candidates_by_category`. Accumulate successful corrections/removals in existing job counts; log a warning and continue when an individual activity fails.

- [ ] **Step 2: Extend maintenance tests for the configured-rule gate**

Verify that an empty `action_configs` list skips all activity-cleanup decisions, while valid rules enable the protection path.

- [ ] **Step 3: Run Rust formatting and focused tests**

Run: `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
Run: `cargo test --manifest-path src-tauri/Cargo.toml listing_maintenance --lib`
Expected: both commands exit 0.

- [ ] **Step 4: Run the broader available checks**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --lib`
Run: `npm test -- --run src/features/ozon`
Expected: no regressions attributable to this change; report unrelated existing failures without modifying them.

- [ ] **Step 5: Inspect the final diff and worktree safety**

Run: `git diff -- src-tauri/src/core/listing_maintenance.rs src-tauri/src/core/ozon.rs src-tauri/src/core/commands.rs`
Run: `git status --short --branch`
Expected: only the requested source/test files are newly modified by this task; pre-existing unrelated changes remain untouched.
