use crate::core::business;
use crate::core::excel::ContentRow;
use crate::core::models::{AttributeDictionaryValue, ImportPreviewInput, VariantListingTemplatePayload, VariantPriceMode};
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::collections::HashSet;

const MULTICOLOR_DICTIONARY_VALUE_ID: i64 = 369_939_085;
const MULTICOLOR_VALUE: &str = "разноцветный";

pub fn validate_template(template: &VariantListingTemplatePayload) -> Result<()> {
    if template.source_shop_id.trim().is_empty() {
        bail!("模板来源店铺不能为空");
    }
    if template.category_id <= 0 || template.type_id <= 0 {
        bail!("类目和商品类型必须有效");
    }
    if template.template_offer_id.trim().is_empty()
        || !template.template_product_payload.is_object()
    {
        bail!("Ozon 模板商品不能为空");
    }
    if template.merge_attribute_id <= 0
        || template.size_attribute_id <= 0
        || template.length_attribute_id <= 0
        || template.width_attribute_id <= 0
    {
        bail!("变体属性 ID 必须大于 0");
    }
    if template.variants.is_empty() {
        bail!("至少需要一个变体");
    }
    let mut orders = HashSet::new();
    for variant in &template.variants {
        if variant.order == 0 || !orders.insert(variant.order) {
            bail!("变体顺序必须从 1 开始且不能重复");
        }
        if variant.size.trim().is_empty()
            || variant.length.trim().is_empty()
            || variant.width.trim().is_empty()
            || variant.weight.trim().is_empty()
            || variant.price_value.trim().is_empty()
        {
            bail!("变体尺寸、长、宽、重量和价格不能为空");
        }
        if variant.primary_image_index == 0 || variant.color_image_index == 0 {
            bail!("首图和颜色样本图序号必须从 1 开始");
        }
        parse_money_minor(&variant.price_value)
            .with_context(|| format!("变体 {} 的价格无效", variant.order))?;
        parse_positive_number(&variant.weight)
            .with_context(|| format!("变体 {} 的重量无效", variant.order))?;
    }
    Ok(())
}

pub fn variant_offer_id(base_offer_id: &str, position: usize) -> String {
    let base_offer_id = base_offer_id.trim();
    if position == 0 {
        base_offer_id.to_string()
    } else {
        format!("{base_offer_id}_{position}")
    }
}

pub fn variant_title(base_title: &str, base_size: &str, variant_size: &str) -> String {
    let base_title = base_title.trim();
    let base_size = base_size.trim();
    let variant_size = variant_size.trim();
    if !base_size.is_empty() && base_title.contains(base_size) {
        base_title.replace(base_size, variant_size)
    } else if variant_size.is_empty() {
        base_title.to_string()
    } else {
        format!("{base_title} {variant_size}")
    }
}

pub fn reorder_images(urls: &[String], one_based_index: usize) -> Result<Vec<String>> {
    if one_based_index == 0 || one_based_index > urls.len() {
        bail!(
            "图片序号 {} 超出范围，当前共有 {} 张图片",
            one_based_index,
            urls.len()
        );
    }
    let selected = one_based_index - 1;
    let mut reordered = Vec::with_capacity(urls.len());
    reordered.push(urls[selected].clone());
    reordered.extend(
        urls.iter()
            .enumerate()
            .filter(|(index, _)| *index != selected)
            .map(|(_, url)| url.clone()),
    );
    Ok(reordered)
}

pub fn build_variant_items(
    row: &ContentRow,
    template: &VariantListingTemplatePayload,
    image_urls: &[String],
) -> Result<Vec<Value>> {
    validate_template(template)?;
    if row.sku.trim().is_empty() {
        bail!("Excel 基础货号不能为空");
    }
    if image_urls.is_empty() {
        bail!("{} 没有可上传图片", row.sku);
    }
    let supports_color_image = template
        .template_product_payload
        .get("color_image")
        .is_some_and(Value::is_string);
    let base_price = template
        .template_product_payload
        .get("price")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let mut variants = template.variants.clone();
    variants.sort_by_key(|variant| variant.order);
    let merge_value = format!("{}{}", template.merge_value_prefix, row.sku.trim());
    let mut items = Vec::with_capacity(variants.len());

    for (position, variant) in variants.iter().enumerate() {
        let ordered_images = reorder_images(image_urls, variant.primary_image_index)?;
        let color_image = image_urls
            .get(variant.color_image_index - 1)
            .cloned()
            .with_context(|| {
                format!(
                    "{} 变体 {} 的颜色样本图序号 {} 超出范围",
                    row.sku, variant.order, variant.color_image_index
                )
            })?;
        let offer_id = variant_offer_id(&row.sku, position);
        let title = variant_title(&row.title, &template.base_title_size_text, &variant.size);
        let price = match template.price_mode {
            VariantPriceMode::Fixed => format_money_minor(parse_money_minor(&variant.price_value)?),
            VariantPriceMode::BaseAdjustment => format_money_minor(
                parse_money_minor(base_price).context("Ozon 模板商品基础价格无效")?
                    + parse_money_minor(&variant.price_value)?,
            ),
        };
        let mut item = business::build_import_item(ImportPreviewInput {
            template_product: template.template_product_payload.clone(),
            offer_id,
            title,
            product_color: MULTICOLOR_VALUE.into(),
            product_color_dictionary_values: vec![AttributeDictionaryValue {
                dictionary_value_id: MULTICOLOR_DICTIONARY_VALUE_ID,
                value: MULTICOLOR_VALUE.into(),
            }],
            color_name: row.color_name.clone(),
            description: row.description.clone(),
            image_urls: ordered_images,
            video_links: Vec::new(),
            rich_json: if row.rich_json.trim().is_empty() {
                None
            } else {
                Some(row.rich_json.clone())
            },
        });
        item["description_category_id"] = json!(template.category_id);
        item["type_id"] = json!(template.type_id);
        item["price"] = json!(price);
        item["weight"] = json!(parse_positive_number(&variant.weight)?);
        if item.get("weight_unit").and_then(Value::as_str).unwrap_or_default().is_empty() {
            item["weight_unit"] = json!("g");
        }
        replace_attribute_value(&mut item, template.merge_attribute_id, &merge_value)?;
        replace_attribute_value(&mut item, template.size_attribute_id, variant.size.trim())?;
        replace_attribute_value(
            &mut item,
            template.length_attribute_id,
            variant.length.trim(),
        )?;
        replace_attribute_value(&mut item, template.width_attribute_id, variant.width.trim())?;
        if supports_color_image {
            item["color_image"] = json!(color_image);
        } else if let Some(object) = item.as_object_mut() {
            object.remove("color_image");
        }
        items.push(item);
    }
    Ok(items)
}

fn replace_attribute_value(item: &mut Value, attribute_id: i64, value: &str) -> Result<()> {
    let attributes = item
        .get_mut("attributes")
        .and_then(Value::as_array_mut)
        .context("Ozon 模板商品缺少 attributes")?;
    let attribute = attributes
        .iter_mut()
        .find(|attribute| attribute.get("id").and_then(Value::as_i64) == Some(attribute_id))
        .with_context(|| format!("Ozon 模板商品缺少属性 {attribute_id}"))?;
    attribute["values"] = json!([{ "value": value }]);
    Ok(())
}

fn extract_existing_offer_ids(data: &Value) -> HashSet<String> {
    data.get("items")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| item.get("offer_id").and_then(Value::as_str))
        .map(str::trim)
        .filter(|offer_id| !offer_id.is_empty())
        .map(str::to_string)
        .collect()
}

fn parse_positive_number(value: &str) -> Result<f64> {
    let parsed = value.trim().parse::<f64>()?;
    if !parsed.is_finite() || parsed <= 0.0 {
        bail!("数值必须大于 0");
    }
    Ok(parsed)
}

fn parse_money_minor(value: &str) -> Result<i64> {
    let value = value.trim();
    if value.is_empty() {
        bail!("价格不能为空");
    }
    let negative = value.starts_with('-');
    let unsigned = value.strip_prefix(['-', '+']).unwrap_or(value);
    let mut parts = unsigned.split('.');
    let whole = parts.next().unwrap_or_default();
    let fraction = parts.next().unwrap_or_default();
    if parts.next().is_some()
        || whole.is_empty()
        || !whole.chars().all(|character| character.is_ascii_digit())
        || !fraction.chars().all(|character| character.is_ascii_digit())
        || fraction.len() > 2
    {
        bail!("价格格式无效: {value}");
    }
    let whole = whole.parse::<i64>()?;
    let fraction = match fraction.len() {
        0 => 0,
        1 => fraction.parse::<i64>()? * 10,
        _ => fraction.parse::<i64>()?,
    };
    let minor = whole
        .checked_mul(100)
        .and_then(|amount| amount.checked_add(fraction))
        .context("价格超出支持范围")?;
    Ok(if negative { -minor } else { minor })
}

fn format_money_minor(value: i64) -> String {
    let sign = if value < 0 { "-" } else { "" };
    let absolute = value.abs();
    format!("{sign}{}.{:02}", absolute / 100, absolute % 100)
}

use crate::core::batch::{self, CloudListingImageUploader, RuntimeShopConfig};
use crate::core::business::list_sku_images;
use crate::core::excel::read_content_rows;
use crate::core::jobs::JobRegistry;
use crate::core::models::{
    JobStatus, MultiVariantPreflightGroup, MultiVariantPreflightResult, MultiVariantPreviewVariant,
    MultiVariantUploadRequest, PreflightIssue,
};
use crate::core::ozon::OzonSellerClient;
use std::path::{Path, PathBuf};

pub fn preflight(request: &MultiVariantUploadRequest) -> Result<MultiVariantPreflightResult> {
    validate_template(&request.template)?;
    let excel_path = PathBuf::from(&request.excel_path);
    let image_root = PathBuf::from(&request.image_root);
    if !excel_path.is_file() {
        bail!("Excel 文件不存在或未选择");
    }
    if !image_root.is_dir() {
        bail!("图片目录不存在或未选择");
    }
    let mut rows = read_content_rows(&excel_path)?;
    if let Some(max_items) = request.max_items.filter(|value| *value > 0) {
        rows.truncate(max_items as usize);
    }
    if rows.is_empty() {
        bail!("Excel 没有可处理的货号");
    }
    let mut seen = HashSet::new();
    let mut groups = Vec::with_capacity(rows.len());
    for row in rows {
        let base_offer_id = row.sku.trim().to_string();
        let mut errors = Vec::new();
        if base_offer_id.is_empty() {
            errors.push("Excel 基础货号不能为空".to_string());
        }
        if !seen.insert(base_offer_id.clone()) {
            errors.push(format!("基础货号重复: {base_offer_id}"));
        }
        let image_paths = if errors.is_empty() {
            match list_sku_images(&image_root.join(&base_offer_id)) {
                Ok(paths) if !paths.is_empty() => paths,
                Ok(_) => {
                    errors.push(format!("{} 没有有效图片", base_offer_id));
                    Vec::new()
                }
                Err(error) => {
                    errors.push(error.to_string());
                    Vec::new()
                }
            }
        } else {
            Vec::new()
        };
        let mut variants = Vec::new();
        let mut definitions = request.template.variants.clone();
        definitions.sort_by_key(|variant| variant.order);
        for (position, variant) in definitions.iter().enumerate() {
            let primary = image_paths.get(variant.primary_image_index.saturating_sub(1));
            let color = image_paths.get(variant.color_image_index.saturating_sub(1));
            if primary.is_none() {
                errors.push(format!(
                    "{} 变体 {} 的首图序号 {} 超出范围",
                    base_offer_id, variant.order, variant.primary_image_index
                ));
            }
            if color.is_none() {
                errors.push(format!(
                    "{} 变体 {} 的颜色样本图序号 {} 超出范围",
                    base_offer_id, variant.order, variant.color_image_index
                ));
            }
            variants.push(MultiVariantPreviewVariant {
                offer_id: variant_offer_id(&base_offer_id, position),
                title: variant_title(
                    &row.title,
                    &request.template.base_title_size_text,
                    &variant.size,
                ),
                size: variant.size.clone(),
                price: variant.price_value.clone(),
                primary_image_path: primary
                    .map(|path| path.display().to_string())
                    .unwrap_or_default(),
                color_image_path: color.map(|path| path.display().to_string()),
            });
        }
        groups.push(MultiVariantPreflightGroup {
            base_offer_id,
            title: row.title,
            image_paths: image_paths
                .iter()
                .map(|path| path.display().to_string())
                .collect(),
            valid: errors.is_empty(),
            errors,
            variants,
        });
    }
    let valid_count = groups.iter().filter(|group| group.valid).count();
    let invalid_count = groups.len() - valid_count;
    let mut issues = Vec::new();
    if valid_count == 0 {
        issues.push(preflight_issue("error", "商品组", "没有通过预检的商品组"));
    } else if invalid_count > 0 {
        issues.push(preflight_issue(
            "warn",
            "商品组",
            &format!(
                "{} 个商品组可上传，{} 个商品组需修正",
                valid_count, invalid_count
            ),
        ));
    } else {
        issues.push(preflight_issue(
            "info",
            "预检",
            &format!("{} 个商品组通过预检，可压缩后上传", valid_count),
        ));
    }
    Ok(MultiVariantPreflightResult { groups, issues })
}

fn preflight_issue(level: &str, scope: &str, message: &str) -> PreflightIssue {
    PreflightIssue {
        level: level.into(),
        scope: scope.into(),
        message: message.into(),
        action_label: None,
        action_target: None,
    }
}

pub async fn run_multi_variant_upload(
    jobs: JobRegistry,
    job_id: String,
    request: MultiVariantUploadRequest,
    runtime: RuntimeShopConfig,
) {
    jobs.update(&job_id, JobStatus::Running, 1, None);
    let result = run_multi_variant_upload_inner(&jobs, &job_id, &request, &runtime).await;
    match result {
        Ok((success_count, failed_count)) => {
            jobs.complete_with_result(&job_id, None, success_count, failed_count)
        }
        Err(error) => {
            jobs.log(&job_id, "error", &error.to_string());
            jobs.fail(&job_id, error.to_string());
        }
    }
}

async fn run_multi_variant_upload_inner(
    jobs: &JobRegistry,
    job_id: &str,
    request: &MultiVariantUploadRequest,
    runtime: &RuntimeShopConfig,
) -> Result<(usize, usize)> {
    if runtime.shop.id != request.template.source_shop_id {
        bail!("所选店铺与变体模板来源店铺不一致");
    }
    let report = preflight(request)?;
    for group in report.groups.iter().filter(|group| !group.valid) {
        for error in &group.errors {
            jobs.log(job_id, "error", error);
        }
    }
    if report.groups.iter().all(|group| !group.valid) {
        bail!("没有通过预检的商品组");
    }
    let uploader = CloudListingImageUploader::new(
        request.cloud_api_base_url.as_deref().unwrap_or_default(),
        request.cloud_auth_token.as_deref().unwrap_or_default(),
    )?;
    let ozon = OzonSellerClient::new(runtime.shop.client_id.clone(), runtime.ozon_api_key.clone())?;
    let base_offer_ids = report
        .groups
        .iter()
        .filter(|group| group.valid)
        .map(|group| group.base_offer_id.clone())
        .collect::<Vec<_>>();
    let mut existing_offer_ids = HashSet::new();
    for chunk in base_offer_ids.chunks(100) {
        let data = ozon.product_info(chunk.to_vec()).await?;
        existing_offer_ids.extend(extract_existing_offer_ids(&data));
    }
    let rows = read_content_rows(Path::new(&request.excel_path))?;
    let image_root = PathBuf::from(&request.image_root);
    let temp_root = std::env::temp_dir()
        .join("ozon-sjsq-multi-variant")
        .join(job_id);
    let total = report.groups.iter().filter(|group| group.valid).count();
    let mut success_count = 0;
    let mut failed_count = 0;
    for (index, group) in report
        .groups
        .into_iter()
        .filter(|group| group.valid)
        .enumerate()
    {
        if jobs.is_cancelled(job_id) {
            return Ok((success_count, failed_count));
        }
        if existing_offer_ids.contains(&group.base_offer_id) {
            success_count += 1;
            jobs.log(
                job_id,
                "info",
                &format!("{} 已在当前店铺存在，原货号及全部变体已整组跳过", group.base_offer_id),
            );
            continue;
        }
        let Some(row) = rows
            .iter()
            .find(|row| row.sku.trim() == group.base_offer_id)
        else {
            failed_count += 1;
            jobs.log(
                job_id,
                "error",
                &format!("{} 在 Excel 中未找到对应商品行", group.base_offer_id),
            );
            continue;
        };
        let image_paths = list_sku_images(&image_root.join(&group.base_offer_id))?;
        let urls = match batch::upload_compressed_images(
            &uploader,
            &image_paths,
            &temp_root,
            &group.base_offer_id,
        )
        .await
        {
            Ok(urls) => urls,
            Err(error) => {
                failed_count += 1;
                jobs.log(
                    job_id,
                    "error",
                    &format!("{} 图片压缩上传失败: {}", group.base_offer_id, error),
                );
                continue;
            }
        };
        let submit_result = match build_variant_items(row, &request.template, &urls) {
            Ok(items) => ozon.import_products(items).await,
            Err(error) => Err(error),
        };
        match submit_result {
            Ok(response) => {
                success_count += 1;
                let task_id = crate::core::business::extract_task_id(&response).unwrap_or_default();
                jobs.log(
                    job_id,
                    "info",
                    &format!(
                        "{} 多变体已提交，{} 个变体，task_id: {}",
                        group.base_offer_id,
                        group.variants.len(),
                        if task_id.is_empty() {
                            "未返回"
                        } else {
                            &task_id
                        }
                    ),
                );
            }
            Err(error) => {
                failed_count += 1;
                jobs.log(
                    job_id,
                    "error",
                    &format!("{} 提交失败: {}", group.base_offer_id, error),
                );
            }
        }
        jobs.update(
            job_id,
            JobStatus::Running,
            (((index + 1) * 99) / total.max(1)) as u8,
            None,
        );
    }
    Ok((success_count, failed_count))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::excel::{write_upload_rows, ContentRow};
    use crate::core::models::{
        MultiVariantUploadRequest, VariantDefinition, VariantListingTemplatePayload,
        VariantPriceMode,
    };
    use serde_json::json;

    fn template() -> VariantListingTemplatePayload {
        VariantListingTemplatePayload {
            source_shop_id: "shop-1".into(),
            category_id: 17028730,
            type_id: 92692,
            template_offer_id: "TEMPLATE".into(),
            template_product_payload: json!({
                "offer_id": "TEMPLATE",
                "name": "地毯 100x150",
                "price": "50.00",
                "currency_code": "CNY",
                "description_category_id": 17028730,
                "type_id": 92692,
                "weight": 180,
                "weight_unit": "g",
                "attributes": [
                    {"id": 9048, "values": [{"value": "old-group"}]},
                    {"id": 6765, "values": [{"value": "100x150"}]},
                    {"id": 8415, "values": [{"value": "150"}]},
                    {"id": 8416, "values": [{"value": "100"}]},
                    {"id": 10096, "values": [{"dictionary_value_id": 61584, "value": "голубой"}]}
                ],
                "color_image": "https://old/color.jpg"
            }),
            merge_attribute_id: 9048,
            merge_value_prefix: "4#".into(),
            size_attribute_id: 6765,
            length_attribute_id: 8415,
            width_attribute_id: 8416,
            base_title_size_text: "100x150".into(),
            price_mode: VariantPriceMode::Fixed,
            variants: vec![
                VariantDefinition {
                    order: 1,
                    size: "90x140".into(),
                    length: "140".into(),
                    width: "90".into(),
                    weight: "200".into(),
                    price_value: "60.00".into(),
                    primary_image_index: 1,
                    color_image_index: 3,
                },
                VariantDefinition {
                    order: 2,
                    size: "140x240".into(),
                    length: "240".into(),
                    width: "140".into(),
                    weight: "320".into(),
                    price_value: "70.00".into(),
                    primary_image_index: 3,
                    color_image_index: 2,
                },
            ],
        }
    }

    fn row() -> ContentRow {
        ContentRow {
            sku: "ZB0000192".into(),
            title: "地毯 100x150".into(),
            product_color: String::new(),
            color_name: String::new(),
            description: "desc".into(),
            rich_json: String::new(),
        }
    }

    #[test]
    fn generates_base_and_suffix_offer_ids() {
        assert_eq!(variant_offer_id("ZB0000192", 0), "ZB0000192");
        assert_eq!(variant_offer_id("ZB0000192", 1), "ZB0000192_1");
        assert_eq!(variant_offer_id("ZB0000192", 2), "ZB0000192_2");
    }

    #[test]
    fn replaces_or_appends_variant_size_in_title() {
        assert_eq!(
            variant_title("地毯 100x150", "100x150", "140x240"),
            "地毯 140x240"
        );
        assert_eq!(
            variant_title("纯色地毯", "100x150", "140x240"),
            "纯色地毯 140x240"
        );
    }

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

    #[test]
    fn builds_variants_with_shared_merge_value_and_independent_images() {
        let items = build_variant_items(&row(), &template(), &["a".into(), "b".into(), "c".into()])
            .unwrap();

        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["offer_id"], "ZB0000192");
        assert_eq!(items[1]["offer_id"], "ZB0000192_1");
        assert_eq!(items[0]["name"], "地毯 90x140");
        assert_eq!(items[1]["name"], "地毯 140x240");
        assert_eq!(items[0]["price"], "60.00");
        assert_eq!(items[1]["price"], "70.00");
        assert_eq!(items[0]["weight"], 200.0);
        assert_eq!(items[1]["weight"], 320.0);
        assert_eq!(items[1]["weight_unit"], "g");
        assert_eq!(items[0]["primary_image"], "a");
        assert_eq!(items[1]["primary_image"], "c");
        assert_eq!(items[0]["images"], json!(["a", "b", "c"]));
        assert_eq!(items[1]["images"], json!(["c", "a", "b"]));
        assert_eq!(items[0]["color_image"], "c");
        assert_eq!(items[1]["color_image"], "b");
        for item in &items {
            assert_eq!(attribute_value(item, 9048), Some("4#ZB0000192"));
        }
        assert_eq!(attribute_value(&items[0], 6765), Some("90x140"));
        assert_eq!(attribute_value(&items[1], 8415), Some("240"));
        assert_eq!(attribute_value(&items[1], 8416), Some("140"));
        for item in &items {
            let color = item["attributes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|attribute| attribute["id"] == 10096)
                .unwrap();
            assert_eq!(color["values"][0]["dictionary_value_id"], MULTICOLOR_DICTIONARY_VALUE_ID);
            assert_eq!(color["values"][0]["value"], MULTICOLOR_VALUE);
        }
    }

    #[test]
    fn extracts_only_existing_base_offer_ids() {
        let ids = extract_existing_offer_ids(&json!({
            "items": [
                {"offer_id": "BASE-1"},
                {"offer_id": "BASE-2_1"}
            ]
        }));
        assert!(ids.contains("BASE-1"));
        assert!(ids.contains("BASE-2_1"));
        assert!(!ids.contains("BASE-2"));
    }

    #[test]
    fn applies_base_price_adjustment_without_float_rounding() {
        let mut template = template();
        template.price_mode = VariantPriceMode::BaseAdjustment;
        template.variants.truncate(1);
        template.variants[0].price_value = "10.25".into();
        let items =
            build_variant_items(&row(), &template, &["a".into(), "b".into(), "c".into()]).unwrap();
        assert_eq!(items[0]["price"], "60.25");
    }

    #[test]
    fn omits_color_image_when_template_does_not_support_it() {
        let mut template = template();
        template
            .template_product_payload
            .as_object_mut()
            .unwrap()
            .remove("color_image");
        template.variants.truncate(1);
        let items =
            build_variant_items(&row(), &template, &["a".into(), "b".into(), "c".into()]).unwrap();
        assert!(items[0].get("color_image").is_none());
    }

    #[test]
    fn preflight_keeps_valid_groups_and_marks_only_out_of_range_groups_invalid() {
        let root =
            std::env::temp_dir().join(format!("ozon-variant-preflight-{}", uuid::Uuid::new_v4()));
        let excel_path = root.join("items.xlsx");
        let image_root = root.join("images");
        std::fs::create_dir_all(image_root.join("ZB1")).unwrap();
        std::fs::create_dir_all(image_root.join("ZB2")).unwrap();
        for filename in ["1.jpg", "2.jpg", "3.jpg"] {
            std::fs::write(image_root.join("ZB1").join(filename), b"image").unwrap();
        }
        std::fs::write(image_root.join("ZB2").join("1.jpg"), b"image").unwrap();
        write_upload_rows(
            &excel_path,
            &[
                ContentRow {
                    sku: "ZB1".into(),
                    title: "地毯 100x150".into(),
                    product_color: String::new(),
                    color_name: String::new(),
                    description: String::new(),
                    rich_json: String::new(),
                },
                ContentRow {
                    sku: "ZB2".into(),
                    title: "地毯 100x150".into(),
                    product_color: String::new(),
                    color_name: String::new(),
                    description: String::new(),
                    rich_json: String::new(),
                },
            ],
        )
        .unwrap();
        let request = MultiVariantUploadRequest {
            cloud_api_base_url: None,
            cloud_auth_token: None,
            shop_id: "shop-1".into(),
            excel_path: excel_path.display().to_string(),
            image_root: image_root.display().to_string(),
            template: template(),
            max_items: None,
        };

        let report = preflight(&request).unwrap();
        assert!(report.groups[0].valid);
        assert!(!report.groups[1].valid);
        assert!(report.groups[1]
            .errors
            .iter()
            .any(|error| error.contains("ZB2") && error.contains("变体 1") && error.contains("3")));
        let _ = std::fs::remove_dir_all(root);
    }

    fn attribute_value(item: &serde_json::Value, id: i64) -> Option<&str> {
        item.get("attributes")?
            .as_array()?
            .iter()
            .find(|attribute| attribute.get("id").and_then(|value| value.as_i64()) == Some(id))?
            .get("values")?
            .as_array()?
            .first()?
            .get("value")?
            .as_str()
    }
}
