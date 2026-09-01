# Multi-Variant Browser Workflow Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix browser preflight crashes, make preflight optional, unify local path picking, and remember the latest multi-variant paths.

**Architecture:** Add a narrowly scoped local-assistant image preview endpoint and a frontend helper that chooses Tauri or browser preview URLs. Reuse `PathInput`, keep backend preflight as the upload-time source of truth, and persist only the two selected paths in localStorage.

**Tech Stack:** React 18, TypeScript, Vitest, Rust 2021, Tauri local assistant.

## Global Constraints

- Do not publish production.
- Do not increment version metadata.
- Do not change ordinary listing behavior.
- Do not remove preflight; make it optional.
- Direct upload must still run backend validation and log failures.

---

### Task 1: Browser-safe local image preview

**Files:**
- Modify: `src-tauri/src/core/local_assistant.rs`
- Modify: `src/features/variant-listing/variantListingUtils.ts`
- Test: `src/features/variant-listing/variantListingUtils.test.ts`

- [ ] Add a failing test for browser and Tauri preview URL selection.
- [ ] Add a local-assistant GET endpoint that serves only supported local image files.
- [ ] Implement browser preview URL encoding and Tauri `convertFileSrc` selection.
- [ ] Run targeted frontend and Rust tests.

### Task 2: Optional preflight and browser path picker

**Files:**
- Modify: `src/features/variant-listing/MultiVariantListingPage.tsx`
- Test: `src/features/variant-listing/MultiVariantListingPage.test.tsx`

- [ ] Add failing tests for optional upload, `PathInput`, and path defaults.
- [ ] Replace native picker calls with `PathInput`.
- [ ] Allow upload without a page preflight when required fields are complete.
- [ ] Keep preflight button and preview results unchanged when requested.
- [ ] Run component tests.

### Task 3: Remember paths and improve task logging

**Files:**
- Modify: `src/features/variant-listing/variantListingUtils.ts`
- Modify: `src/features/variant-listing/MultiVariantListingPage.tsx`
- Modify: `src-tauri/src/core/variant_listing.rs`
- Test: `src/features/variant-listing/variantListingUtils.test.ts`

- [ ] Add failing tests for saved-path fallback and persistence.
- [ ] Persist the latest Excel and image-root paths.
- [ ] Log skipped invalid groups and missing rows during direct upload.
- [ ] Run targeted tests.

### Task 4: Full local verification

- [ ] Run `npm test -- --run`.
- [ ] Run `npm run build` and `npm run build:web`.
- [ ] Run `cargo test --manifest-path src-tauri/Cargo.toml`.
- [ ] Start local Vite and local assistant if needed.
- [ ] Verify the local page remains available for user testing.