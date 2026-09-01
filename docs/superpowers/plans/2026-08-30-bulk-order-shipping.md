# Bulk Order Shipping Implementation Plan

> **For agentic workers:** Implement task-by-task with TDD. Do not publish without explicit user approval.

**Goal:** Allow users to select multiple awaiting-packaging orders and submit them to Ozon for shipping preparation with clear progress and per-order results.

**Architecture:** Reuse the existing row selection and single-order `api.shipOrderPosting` command. The page processes eligible selected orders sequentially, updates successful rows from Ozon responses, retains failed selections, and reports success/failure/skipped order numbers.

**Tech Stack:** React, TypeScript, Vitest, Testing Library, existing Tauri/local-assistant API.

## Global Constraints

- Only orders with status `awaiting_packaging` and a shop ID are submitted.
- A single failure must not stop later orders.
- Successful rows are unselected; failed rows remain selected.
- No backend or Ozon API contract changes.
- Do not publish as part of this implementation.

---

### Task 1: Batch Shipping Interaction

**Files:**
- Modify: `src/features/orders/OrdersPage.tsx`
- Test: `src/features/orders/OrdersPage.test.tsx`

- [ ] Add a failing test selecting eligible, skipped, successful, and failed orders.
- [ ] Verify the test fails because the batch action does not exist.
- [ ] Add batch progress state and a `shipSelectedOrders` sequential handler.
- [ ] Add the batch action button near existing selection actions.
- [ ] Update successful rows, retain failed selections, and render a detailed summary.
- [ ] Run the focused test and the complete OrdersPage test file.
- [ ] Run the complete frontend test suite and production build.
