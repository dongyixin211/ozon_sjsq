# Multi-Variant Batch Listing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an independent multi-variant listing workflow that reads the existing listing Excel, applies a saved category variant template, uploads each product group's compressed images once, and submits variants with independent primary and color-sample image choices.

**Architecture:** Store variant templates in the existing generic `templates` table with kind `multi_variant_listing`; keep template parsing and variant payload construction in a new focused Rust module. Add dedicated Tauri preflight/start commands and a standalone React page, while reusing the existing Excel reader, deterministic image ordering, compression function, platform OSS uploader, Ozon client, job service, and generic template CRUD APIs.

**Tech Stack:** Rust 2021, Tauri 2, rusqlite generic templates table, serde/serde_json, React 18, TypeScript, Vitest, Testing Library.

## Global Constraints

- Add a separate “多变体上架” menu; do not add this workflow inside the existing `OzonPage` listing form.
- Keep the existing listing Excel format and `ContentRow` unchanged.
- Variant 1 uses the Excel base offer ID; later variants use `_1`, `_2`, and so on.
- Every variant in one group uses the same merge-card value: configured prefix plus the Excel base offer ID.
- Primary image and color-sample image indexes are one-based and independently configurable per variant.
- Reuse `business::list_sku_images`, `media::create_compressed_upload_copy`, and `batch::CloudListingImageUploader`.
- Upload compressed copies only; never upload source originals.
- Compress and upload each group image once, then reuse the returned URLs across all variants.
- Do not modify the ordinary batch-listing call path except for narrowly exposing reusable helpers.
- Do not publish, increment `0.3.62`, commit, or revert unrelated working-tree changes during this implementation.

---

## File Structure

- Create `src-tauri/src/core/variant_listing.rs`: template validation, preflight rows, offer/title/image transformation, grouped upload orchestration, and focused Rust tests.
- Modify `src-tauri/src/core/models.rs`: serialized request, template payload, preview, and job types shared by commands.
- Modify `src-tauri/src/core/batch.rs`: expose only the existing compressed-upload helper boundary needed by the new module.
- Modify `src-tauri/src/core/commands.rs`: add preflight and start commands; load shop secrets and create the background job.
- Modify `src-tauri/src/core/mod.rs` and `src-tauri/src/lib.rs`: register the new module and commands.
- Modify `src-tauri/src/core/db.rs`: add the new job-kind string mapping only; template persistence continues through the existing generic table.
- Modify `packages/shared/src/types.ts`: frontend contracts for templates, preflight groups, requests, and the new job kind.
- Modify `src/lib/api.ts`: typed Tauri bridge methods with platform upload context.
- Create `src/features/variant-listing/variantContracts.test.ts`: shared contract compile/runtime fixture.
- Create `src/features/variant-listing/variantListingUtils.ts`: frontend parsing, defaults, validation, and preview helpers.
- Create `src/features/variant-listing/variantListingUtils.test.ts`: pure utility tests.
- Create `src/features/variant-listing/MultiVariantListingPage.tsx`: template editor and batch-upload workflow.
- Create `src/features/variant-listing/MultiVariantListingPage.test.tsx`: component behavior tests.
- Modify `src/workspace/navigation.ts`, `src/workspace/featurePermissions.ts`, and `src/App.tsx`: independent navigation and page rendering.
- Modify `src/lib/format.ts`: Chinese label for the new job kind.

---

### Task 1: Define Shared Variant Contracts

**Files:**
- Modify: `packages/shared/src/types.ts`
- Modify: `src-tauri/src/core/models.rs`
- Create: `src/features/variant-listing/variantContracts.test.ts`

**Interfaces:**
- Produces: `VariantListingTemplatePayload`, `VariantDefinition`, `VariantPriceMode`, `MultiVariantPreflightGroup`, `MultiVariantPreflightResult`, and `MultiVariantUploadRequest` in matching camelCase JSON shapes.
- Produces: job kind `multi_variant_batch_upload` / Rust variant `MultiVariantBatchUpload`.

- [ ] **Step 1: Add a failing shared-contract test**

Create `src/features/variant-listing/variantContracts.test.ts` importing all new types from `@shared/types` and instantiate this exact valid fixture. The test should assert the two image indexes stay independent after a JSON round trip. Because the exports do not exist yet, TypeScript/Vitest compilation must fail.

```ts
import { describe, expect, it } from "vitest";
import type { MultiVariantUploadRequest, VariantListingTemplatePayload } from "@shared/types";

describe("variant listing contracts", () => {
  it("preserves independent primary and color image indexes", () => {
    const template: VariantListingTemplatePayload = {
      sourceShopId: "shop-1", categoryId: 17028730, typeId: 92692,
      templateOfferId: "TEMPLATE", templateProductPayload: { offer_id: "TEMPLATE" },
      mergeAttributeId: 9048, mergeValuePrefix: "4#",
      sizeAttributeId: 6765, lengthAttributeId: 8415, widthAttributeId: 8416,
      baseTitleSizeText: "100x150", priceMode: "fixed",
      variants: [{ order: 1, size: "90x140", length: "140", width: "90", priceValue: "60", primaryImageIndex: 1, colorImageIndex: 4 }],
    };
    const request: MultiVariantUploadRequest = { shopId: "shop-1", excelPath: "items.xlsx", imageRoot: "images", template };
    expect(JSON.parse(JSON.stringify(request)).template.variants[0]).toMatchObject({ primaryImageIndex: 1, colorImageIndex: 4 });
  });
});
```

Required contract:

```ts
export type VariantPriceMode = "fixed" | "base_adjustment";

export interface VariantDefinition {
  order: number;
  size: string;
  length: string;
  width: string;
  priceValue: string;
  primaryImageIndex: number;
  colorImageIndex: number;
}

export interface VariantListingTemplatePayload {
  sourceShopId: string;
  categoryId: number;
  typeId: number;
  templateOfferId: string;
  templateProductPayload: unknown;
  mergeAttributeId: number;
  mergeValuePrefix: string;
  sizeAttributeId: number;
  lengthAttributeId: number;
  widthAttributeId: number;
  baseTitleSizeText: string;
  priceMode: VariantPriceMode;
  variants: VariantDefinition[];
}

export interface MultiVariantUploadRequest {
  cloudApiBaseUrl?: string;
  cloudAuthToken?: string;
  shopId: string;
  excelPath: string;
  imageRoot: string;
  template: VariantListingTemplatePayload;
  maxItems?: number;
}
```

- [ ] **Step 2: Run the contract test and verify failure**

Run: `npm test -- src/features/variant-listing/variantContracts.test.ts`
Expected: FAIL because the new shared type exports do not exist.

- [ ] **Step 3: Add matching Rust and TypeScript types**

Add Rust models using `#[serde(rename_all = "camelCase")]`. Define preflight output explicitly:

```rust
pub struct MultiVariantPreflightResult {
    pub groups: Vec<MultiVariantPreflightGroup>,
    pub issues: Vec<PreflightIssue>,
}

pub struct MultiVariantPreflightGroup {
    pub base_offer_id: String,
    pub title: String,
    pub image_paths: Vec<String>,
    pub variants: Vec<MultiVariantPreviewVariant>,
    pub valid: bool,
    pub errors: Vec<String>,
}

pub struct MultiVariantPreviewVariant {
    pub offer_id: String,
    pub title: String,
    pub size: String,
    pub price: String,
    pub primary_image_path: String,
    pub color_image_path: Option<String>,
}
```

Add `MultiVariantBatchUpload` to Rust and TypeScript job-kind unions without changing existing serialized values.

- [ ] **Step 4: Run compile checks**

Run: `cargo check --manifest-path src-tauri/Cargo.toml`
Expected: PASS.

Run: `npm test -- src/features/variant-listing/variantContracts.test.ts`
Expected: PASS.

Run: `npm run build`
Expected: PASS before later tasks import new modules.

---

### Task 2: Build and Test Pure Variant Transformation

**Files:**
- Create: `src-tauri/src/core/variant_listing.rs`
- Modify: `src-tauri/src/core/mod.rs`
- Test: inline `#[cfg(test)]` module in `src-tauri/src/core/variant_listing.rs`

**Interfaces:**
- Consumes: models from Task 1 and `business::build_import_item`.
- Produces: `validate_template(template: &VariantListingTemplatePayload) -> Result<()>`.
- Produces: `variant_offer_id(base_offer_id: &str, position: usize) -> String`.
- Produces: `variant_title(base_title: &str, base_size: &str, variant_size: &str) -> String`.
- Produces: `reorder_images(urls: &[String], one_based_index: usize) -> Result<Vec<String>>`.
- Produces: `build_variant_items(row: &ContentRow, template: &VariantListingTemplatePayload, image_urls: &[String]) -> Result<Vec<Value>>`.

- [ ] **Step 1: Write failing Rust tests for identifiers and title replacement**

```rust
#[test]
fn generates_base_and_suffix_offer_ids() {
    assert_eq!(variant_offer_id("ZB0000192", 0), "ZB0000192");
    assert_eq!(variant_offer_id("ZB0000192", 1), "ZB0000192_1");
    assert_eq!(variant_offer_id("ZB0000192", 2), "ZB0000192_2");
}

#[test]
fn replaces_or_appends_variant_size_in_title() {
    assert_eq!(variant_title("地毯 100x150", "100x150", "140x240"), "地毯 140x240");
    assert_eq!(variant_title("纯色地毯", "100x150", "140x240"), "纯色地毯 140x240");
}
```

- [ ] **Step 2: Run the focused tests and verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml variant_listing::tests::generates_base_and_suffix_offer_ids`
Expected: FAIL because the module/functions do not exist.

- [ ] **Step 3: Implement minimal identifier and title helpers**

Use trimmed strings. Position `0` returns the base ID; position `n > 0` returns `format!("{base_offer_id}_{n}")`. Replace all occurrences of non-empty `base_title_size_text`; append one space plus variant size only when replacement did not occur.

- [ ] **Step 4: Write failing tests for independent image selection**

```rust
#[test]
fn moves_selected_primary_image_without_reordering_the_rest() {
    let urls = vec!["a".into(), "b".into(), "c".into(), "d".into()];
    assert_eq!(reorder_images(&urls, 3).unwrap(), vec!["c", "a", "b", "d"]);
}

#[test]
fn rejects_zero_and_out_of_range_image_indexes() {
    let urls = vec!["a".into(), "b".into()];
    assert!(reorder_images(&urls, 0).is_err());
    assert!(reorder_images(&urls, 3).is_err());
}
```

- [ ] **Step 5: Implement image reordering and template validation**

`reorder_images` clones the selected compressed URL first and then appends every other URL in original order. `validate_template` rejects empty variants, mismatched/zero IDs, blank size/dimensions/price, duplicate `order`, non-positive image indexes, and unsupported price modes.

- [ ] **Step 6: Write failing payload tests**

Construct a template with three variants and a template payload containing attributes for merge, size, length, width plus `color_image`. Assert:

- all three items share `4#ZB0000192` for the merge attribute;
- offer IDs are base, `_1`, `_2`;
- primary image indexes 1, 3, 2 produce the expected `images` ordering and `primary_image`;
- color image indexes 2, 1, 3 remain independent;
- templates without a string `color_image` omit that field;
- fixed prices are written exactly;
- base-adjustment prices add the configured decimal adjustment to the template price without floating-point rounding.

- [ ] **Step 7: Implement minimal payload overrides**

Start each item through `business::build_import_item`, then use focused helpers to replace attributes by numeric ID and set `offer_id`, `name`, `price`, `images`, `primary_image`, and conditional `color_image`. Parse prices as integer minor units or normalized decimal strings; do not use `f32`/`f64` arithmetic.

- [ ] **Step 8: Run all variant module tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml variant_listing`
Expected: PASS.

---

### Task 3: Add Preflight and Grouped Upload Execution

**Files:**
- Modify: `src-tauri/src/core/variant_listing.rs`
- Modify: `src-tauri/src/core/batch.rs`
- Modify: `src-tauri/src/core/commands.rs`
- Modify: `src-tauri/src/core/db.rs`
- Modify: `src-tauri/src/lib.rs`
- Test: inline tests in `src-tauri/src/core/variant_listing.rs` and `src-tauri/src/core/db.rs`

**Interfaces:**
- Consumes: `excel::read_content_rows`, `business::list_sku_images`, `media::create_compressed_upload_copy`, `CloudListingImageUploader`, `OzonClient::import_products`, and Task 2 payload helpers.
- Produces: `preflight(request: &MultiVariantUploadRequest) -> Result<MultiVariantPreflightResult>`.
- Produces: `run_multi_variant_upload(jobs, job_id, request, shop, api_key) -> Future<Output = ()>`.
- Produces Tauri commands `preflight_multi_variant_upload` and `start_multi_variant_upload`.

- [ ] **Step 1: Write failing preflight tests**

Use temporary Excel/image fixtures following existing `batch.rs` tests. Cover:

```rust
#[test]
fn preflight_marks_only_the_invalid_group_when_an_image_index_is_out_of_range() {
    // ZB1 has three images and passes; ZB2 has one image while variant 2 requests image 2.
    // Assert groups[0].valid == true, groups[1].valid == false,
    // and groups[1].errors mentions ZB2, variant 2, and requested image 2.
}
```

Also cover duplicate Excel SKUs, missing image directory, empty variants, and `max_items` limiting groups before validation.

- [ ] **Step 2: Run preflight tests and verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml variant_listing::tests::preflight`
Expected: FAIL because preflight is not implemented.

- [ ] **Step 3: Implement preflight without network or uploads**

Read Excel rows, apply `max_items`, detect duplicate base offer IDs, scan sorted image paths, validate both one-based indexes for every variant, and populate preview paths from the local sorted image list. Return global issues for invalid request/shop-independent settings and group errors for per-SKU failures. Do not compress, upload, or contact Ozon.

- [ ] **Step 4: Extract a reusable compressed upload helper**

In `batch.rs`, expose a narrowly scoped helper:

```rust
pub(crate) async fn upload_compressed_images(
    uploader: &CloudListingImageUploader,
    images: &[PathBuf],
    upload_temp_root: &Path,
    offer_id: &str,
) -> Result<Vec<String>>
```

Move only the existing no-watermark compression/upload loop into this helper. Keep ordinary batch upload behavior and logs unchanged by adapting its call site to the helper only where behavior is identical.

- [ ] **Step 5: Write a testable upload-once orchestration seam**

Define an internal trait or closure boundary that accepts a group’s sorted paths and returns URL strings. Test with a counting fake that three variants and four local images invoke image upload exactly four times, not twelve times, and that all item payloads reuse those four URL values.

- [ ] **Step 6: Implement grouped upload execution**

For every valid preflight group:

1. Upload the sorted images once through `upload_compressed_images`.
2. Build every variant item from the one URL list.
3. Call `ozon.import_products(items)` once for the group.
4. Log base offer ID, generated offer IDs, image count, task ID, or precise error.
5. Continue to the next group after a group failure.
6. Finish the job with group-level `success_count` and `failed_count`.

- [ ] **Step 7: Add commands and job-kind persistence**

`preflight_multi_variant_upload` verifies the selected shop exists, matches `template.source_shop_id`, and has an API key before combining those issues with local preflight output. `start_multi_variant_upload` rejects any error-level preflight issue, creates `JobKind::MultiVariantBatchUpload`, and spawns the runner.

Update `parse_job_kind` / `job_kind_to_str` with `multi_variant_batch_upload`, and register both commands in `src-tauri/src/lib.rs`.

- [ ] **Step 8: Run Rust validation**

Run: `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
Expected: PASS.

Run: `cargo test --manifest-path src-tauri/Cargo.toml variant_listing`
Expected: PASS.

Run: `cargo test --manifest-path src-tauri/Cargo.toml core::db::tests`
Expected: PASS.

Run: `cargo check --manifest-path src-tauri/Cargo.toml`
Expected: PASS.

---

### Task 4: Add Typed Frontend API and Template Utilities

**Files:**
- Modify: `src/lib/api.ts`
- Create: `src/features/variant-listing/variantListingUtils.ts`
- Create: `src/features/variant-listing/variantListingUtils.test.ts`

**Interfaces:**
- Consumes: Task 1 shared contracts and existing `api.listTemplates/saveTemplate/deleteTemplate`.
- Produces: `MULTI_VARIANT_TEMPLATE_KIND = "multi_variant_listing"`.
- Produces: `defaultVariantDefinition(order: number): VariantDefinition`.
- Produces: `parseVariantTemplatePayload(payload: unknown): VariantListingTemplatePayload`.
- Produces API methods `preflightMultiVariantUpload(request)` and `startMultiVariantUpload(request)`.

- [ ] **Step 1: Write failing utility tests**

```ts
it("creates one-based image defaults", () => {
  expect(defaultVariantDefinition(1)).toMatchObject({
    order: 1,
    primaryImageIndex: 1,
    colorImageIndex: 1,
  });
});

it("rejects invalid saved payloads instead of silently repairing them", () => {
  expect(() => parseVariantTemplatePayload({ variants: [] })).toThrow(/变体/);
});
```

Also test sorting variants by `order`, positive integer image indexes, required source shop/category/type/template payload, fixed/base-adjustment price modes, and JSON round-trip stability.

- [ ] **Step 2: Run tests and verify failure**

Run: `npm test -- src/features/variant-listing/variantListingUtils.test.ts`
Expected: FAIL because the utility module does not exist.

- [ ] **Step 3: Implement minimal utilities**

Use `zod` already present in the project to parse persisted `unknown` payloads. Do not add a dependency. Return concise Chinese validation messages used by the editor and skip speculative automatic migration of malformed templates.

- [ ] **Step 4: Add typed Tauri calls**

Add:

```ts
preflightMultiVariantUpload: (request: MultiVariantUploadRequest) =>
  call<MultiVariantPreflightResult>(
    "preflight_multi_variant_upload",
    { request: withPlatformUploadContext(request) },
    () => { throw new Error("多变体上架需要打开桌面客户端"); },
  ),
startMultiVariantUpload: (request: MultiVariantUploadRequest) =>
  call<JobSummary>(
    "start_multi_variant_upload",
    { request: withPlatformUploadContext(request) },
    () => { throw new Error("多变体上架需要打开桌面客户端"); },
  ),
```

The browser fallback must explain that desktop/local assistant is required; it must not pretend an upload succeeded.

- [ ] **Step 5: Run utility tests and TypeScript build**

Run: `npm test -- src/features/variant-listing/variantListingUtils.test.ts`
Expected: PASS.

Run: `npm run build`
Expected: PASS.

---

### Task 5: Build the Template Editor

**Files:**
- Create: `src/features/variant-listing/MultiVariantListingPage.tsx`
- Create: `src/features/variant-listing/MultiVariantListingPage.test.tsx`

**Interfaces:**
- Consumes: `shops`, `settings`, generic template APIs, Ozon product lookup APIs, and Task 4 utilities.
- Produces: `MultiVariantListingPage({ shops, settings, onChanged, onNavigate })`.

- [ ] **Step 1: Write failing component tests for template editing**

Mock `api.listTemplates`, `api.saveTemplate`, `api.deleteTemplate`, `api.getProductInfo`, `api.getProductAttributes`, and `api.getProductDescription`. Verify:

- page displays “变体模板” and “批量上传” sections;
- a new template starts with one variant whose two image indexes are `1`;
- clicking “添加变体” creates order 2 but no offer-ID input;
- each row exposes size, length, width, price, primary image index, and color image index;
- saving reads the online template product snapshot and persists kind `multi_variant_listing`;
- malformed or incomplete fields show errors and do not call `saveTemplate`;
- deleting confirms and calls `deleteTemplate`.

- [ ] **Step 2: Run the component test and verify failure**

Run: `npm test -- src/features/variant-listing/MultiVariantListingPage.test.tsx`
Expected: FAIL because the page does not exist.

- [ ] **Step 3: Implement the template list and editor**

Keep the editor visually compact:

- top cards show saved templates with source shop, category/type, and variant count;
- editor groups common fields separately from a clear variant table;
- variant rows use numeric inputs with `min=1` for both image indexes;
- helper copy says image indexes follow sorted folder order and may differ;
- save first reads and combines product info, attributes, and description using the same approach as `OzonPage`, then stores the snapshot in the generic templates table;
- copied templates receive a new ID only after saving.

- [ ] **Step 4: Run template editor tests**

Run: `npm test -- src/features/variant-listing/MultiVariantListingPage.test.tsx`
Expected: PASS for template editing cases.

---

### Task 6: Build Preflight Preview and Upload Workflow

**Files:**
- Modify: `src/features/variant-listing/MultiVariantListingPage.tsx`
- Modify: `src/features/variant-listing/MultiVariantListingPage.test.tsx`

**Interfaces:**
- Consumes: Task 4 API methods and `MultiVariantPreflightResult`.
- Produces: selected shop/template/Excel/image-root workflow, grouped preview, and job-start callback.

- [ ] **Step 1: Write failing upload workflow tests**

Verify:

- upload shop options are restricted to the selected template’s `sourceShopId`;
- file and directory picker buttons populate Excel and image-root fields;
- “执行预检” calls the API with template payload and paths;
- valid groups show generated offer IDs, sizes, prices, primary-image thumbnails, and color-image thumbnails;
- invalid groups show their specific errors and are not counted as uploadable;
- upload is disabled when no valid group exists or when global error issues exist;
- successful start displays the returned job and calls `onChanged`;
- the page never provides a source-image/original-upload option.

- [ ] **Step 2: Run workflow tests and verify failure**

Run: `npm test -- src/features/variant-listing/MultiVariantListingPage.test.tsx`
Expected: FAIL for the new workflow assertions.

- [ ] **Step 3: Implement preflight state and grouped preview**

Import `convertFileSrc` from `@tauri-apps/api/core` and convert every non-empty local preview path before assigning it to an `<img src>`. Keep each group collapsed by default except invalid groups; show “压缩后上传，每张图片仅上传一次” near the confirmation action.

- [ ] **Step 4: Implement upload confirmation**

Require a successful, unchanged preflight result before starting. If the user changes shop, template, Excel path, image root, or max item count, clear the previous preflight result. Start only when there are no global error issues and at least one valid group.

- [ ] **Step 5: Run page tests**

Run: `npm test -- src/features/variant-listing/MultiVariantListingPage.test.tsx`
Expected: PASS.

---

### Task 7: Wire Independent Navigation and Job Labels

**Files:**
- Modify: `src/workspace/navigation.ts`
- Test unchanged behavior: `src/workspace/featurePermissions.ts`
- Modify: `src/App.tsx`
- Modify: `src/lib/format.ts`
- Create: `src/workspace/navigation.test.ts`
- Create: `src/lib/format.test.ts`

**Interfaces:**
- Consumes: `MultiVariantListingPage` from Tasks 5-6.
- Produces: page key `multiVariantListing`, listing-module menu label “多变体上架”, and job label “多变体批量上架”.

- [ ] **Step 1: Write failing navigation and format tests**

Create the two focused test files and verify:

```ts
expect(workspaceModules.find((item) => item.key === "listing")?.pages)
  .toContainEqual({ key: "multiVariantListing", label: "多变体上架" });
expect(jobKindText("multi_variant_batch_upload")).toBe("多变体批量上架");
```

Also verify `isMembershipRequiredPage("multiVariantListing")` is true and `PAGE_FEATURE_MAP.multiVariantListing` is undefined, matching the existing `ozon` page behavior.

- [ ] **Step 2: Run focused tests and verify failure**

Run: `npm test -- src/workspace/navigation.test.ts src/lib/format.test.ts`
Expected: FAIL for the missing page key and job label.

- [ ] **Step 3: Add page key, menu, permission mapping, and render branch**

Add `multiVariantListing` under the existing “上架” module, import the page in `App.tsx`, and render it with `shops`, `settings`, `onChanged={refresh}`, and `onNavigate={navigate}`. Do not add a new `PAGE_FEATURE_MAP` entry: the page follows the same membership-required access rule as the existing `ozon` shop-management page, so active members see it without requiring an undeployed cloud feature flag. Do not move or modify the ordinary shop-management entry.

- [ ] **Step 4: Add job label and run tests**

Run: `npm test -- src/workspace/navigation.test.ts src/lib/format.test.ts`
Expected: PASS.

Run: `npm run build`
Expected: PASS.

---

### Task 8: Full Verification and Local Smoke Test

**Files:**
- Modify only files required to fix failures caused by Tasks 1-7.
- Do not edit version files or deployment manifests.

**Interfaces:**
- Consumes: complete feature.
- Produces: verified local implementation ready for user testing, not production deployment.

- [ ] **Step 1: Run focused frontend tests**

Run: `npm test -- src/features/variant-listing/variantListingUtils.test.ts src/features/variant-listing/MultiVariantListingPage.test.tsx`
Expected: PASS.

- [ ] **Step 2: Run focused Rust tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml variant_listing`
Expected: PASS.

- [ ] **Step 3: Run complete frontend tests**

Run: `npm test`
Expected: PASS, except pre-existing unrelated failures must be reported and not repaired unless caused by this feature.

- [ ] **Step 4: Run complete Rust checks**

Run: `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
Expected: PASS.

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: PASS, except pre-existing unrelated failures must be reported separately.

- [ ] **Step 5: Run production frontend build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 6: Start local desktop development build**

Run: `npm run tauri:dev`
Expected: desktop client starts on the existing local-assistant port and the “多变体上架” menu is visible to any active member under the same access rule as the existing Ozon shop-management page.

- [ ] **Step 7: Perform non-destructive smoke verification**

Using one test Excel row and at least three local compressed-source images:

- create a three-variant template;
- select primary image indexes 1, 2, 3;
- select at least one different color-sample index;
- run preflight and verify thumbnails/offer IDs/titles/prices;
- do not press final Ozon upload unless the user explicitly supplies a test shop/product and authorizes the API submission.

- [ ] **Step 8: Report local readiness**

Report changed files, exact test/build results, any pre-existing failures, local launch status, and the fact that production version/deployment files remain unchanged.
