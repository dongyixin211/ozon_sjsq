# Admin User Roles Pagination Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add phone/nickname search and 10-row pagination to the admin user roles page while preserving role edits and current query state.

**Architecture:** Reuse the existing `/admin/users` endpoint with `keyword`, `limit`, and `offset`. Store role-page query state in the existing admin page script, render compact controls around the current table, and reload the same page after role saves.

**Tech Stack:** Static HTML/CSS/JavaScript admin UI, Fastify admin API, Node test runner.

## Global Constraints

- Default page size is exactly 10.
- Search matches phone or nickname through the existing API.
- Keep current search, page, and page size after saving roles.
- Do not add dependencies or database migrations.
- Do not commit changes.

---

### Task 1: Add role-page controls and state

**Files:**
- Modify: `server/src/public/admin.html`
- Test: `server/src/admin-ui.test.ts`

- [ ] Add a regression test asserting search, page-size, total, and pagination controls exist.
- [ ] Add the search input, search/reset buttons, page-size selector, count label, and previous/next/page input controls.
- [ ] Add role-page state with `keyword`, `page`, `limit: 10`, and `total`.

### Task 2: Wire paginated loading and navigation

**Files:**
- Modify: `server/src/public/admin.html`
- Test: `server/src/admin-ui.test.ts`

- [ ] Change `loadRoles` to request `/admin/users` with encoded `keyword`, `limit`, and `offset`.
- [ ] Render empty-state rows and pagination status from `total`.
- [ ] Bind search, Enter, clear, page-size, previous, next, and page-jump actions.
- [ ] Preserve query state when saving a role and clamp pages after reload.

### Task 3: Verify and publish

**Files:**
- Verify: `server/src/admin-ui.test.ts`
- Verify: `server/src/public/admin.html`

- [ ] Run the focused admin UI test.
- [ ] Run server TypeScript checks and server tests.
- [ ] Deploy the current workspace to production.
- [ ] Verify service health and production admin HTML contains the new controls.