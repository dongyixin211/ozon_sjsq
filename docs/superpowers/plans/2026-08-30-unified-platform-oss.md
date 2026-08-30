# Unified Platform OSS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every client-side product image upload use the platform presigned OSS uploader without per-shop OSS configuration.

**Architecture:** Reuse the existing `CloudListingImageUploader` as the single upload boundary. Pass cloud API base URL and authenticated user token into listed-update and follow workflows, remove runtime shop OSS resolution, and remove legacy OSS configuration controls from the UI while retaining database compatibility fields.

**Tech Stack:** Rust/Tauri, React/TypeScript, Fastify presigned upload endpoints, Vitest, Cargo tests.

## Global Constraints

- Do not delete or migrate legacy OSS database fields.
- Do not expose credentials or tokens in logs or errors.
- Do not publish until explicitly requested.
- Preserve current image ordering, compression, and watermark behavior.

---

### Task 1: Make the platform uploader reusable

**Files:**
- Modify: `src-tauri/src/core/batch.rs`

- [ ] Add failing visibility/reuse tests around the platform uploader contract.
- [ ] Expose the uploader and upload method within the crate.
- [ ] Run focused Rust tests.

### Task 2: Move listed product image updates to platform OSS

**Files:**
- Modify: `src-tauri/src/core/models.rs`
- Modify: `src-tauri/src/core/commands.rs`
- Modify: `src-tauri/src/core/batch.rs`
- Modify: `src/lib/api.ts`
- Modify: `shared/types.ts` or the actual shared type source

- [ ] Add cloud API/token fields to the request contract.
- [ ] Add failing tests proving image updates do not require shop OSS.
- [ ] Replace `AliyunOssClient` upload with `CloudListingImageUploader`.
- [ ] Inject the current cloud token for desktop and browser-local-assistant calls.
- [ ] Run focused Rust and TypeScript tests.

### Task 3: Move follow watermark uploads to platform OSS

**Files:**
- Modify: `src-tauri/src/core/models.rs`
- Modify: `src-tauri/src/core/follow.rs`
- Modify: `src-tauri/src/core/commands.rs`
- Modify: `src-tauri/src/core/local_assistant.rs`
- Modify: `src/lib/api.ts`
- Modify: shared request types

- [ ] Add cloud upload context to manual and automated follow requests.
- [ ] Add failing tests proving watermarked follow uploads do not require shop OSS.
- [ ] Reuse the platform uploader for generated watermark images.
- [ ] Remove effective-shop OSS resolution from follow pair creation.
- [ ] Run focused Rust tests.

### Task 4: Remove obsolete runtime and settings dependencies

**Files:**
- Modify: `src-tauri/src/core/commands.rs`
- Modify: `src-tauri/src/core/batch.rs`
- Modify: `src/features/settings/SettingsPage.tsx`
- Modify: `src/lib/api.ts`
- Modify: relevant frontend tests

- [ ] Remove unused runtime `oss_secret` propagation.
- [ ] Stop auto-listing from resolving store OSS.
- [ ] Remove OSS form, table status, and test-upload UI.
- [ ] Keep legacy model/database fields for compatibility.
- [ ] Run frontend tests.

### Task 5: Full verification

**Files:**
- Verify only

- [ ] Run `cargo test --manifest-path src-tauri/Cargo.toml --lib`.
- [ ] Run `npm test`.
- [ ] Run `npm run build` and `npm run build:web`.
- [ ] Run `npm run check` from `server`.
- [ ] Confirm no business path constructs `AliyunOssClient`.
- [ ] Confirm no visible settings UI asks users for OSS credentials.
