use crate::core::ai::{
    is_cloud_proxy_provider, is_missing_chat_content_error, is_ollama_provider, is_pixel_provider,
    is_retryable_image_error, CopyPayload, OpenAiCompatibleClient, TitlePayload,
};
use crate::core::business::{is_ai_generated_image, list_sku_images};
use crate::core::excel::{self, ContentRow};
use crate::core::jobs::JobRegistry;
use crate::core::models::{JobStatus, LocalSceneRequest, MaterialsRequest};
use crate::core::secrets;
use anyhow::{Context, Result};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilterType, PngEncoder};
use image::imageops::{self, FilterType};
use image::{
    DynamicImage, ExtendedColorType, GenericImageView, ImageBuffer, ImageEncoder, Rgba, RgbaImage,
};
use rayon::prelude::*;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
use tokio::task::JoinSet;

const DEFAULT_PORTRAIT_SIZE: (u32, u32) = (1200, 1600);
const MAX_UPLOAD_WIDTH: u32 = 1500;
const MAX_UPLOAD_HEIGHT: u32 = 2000;
const UPLOAD_TARGET_BYTES: usize = 512 * 1024;
const UPLOAD_INITIAL_JPEG_QUALITY: u8 = 82;
const UPLOAD_MIN_JPEG_QUALITY: u8 = 70;
const TITLE_CONCURRENCY_LIMIT: usize = 5;
const OLLAMA_TITLE_CONCURRENCY_LIMIT: usize = 8;
const TITLE_RETRY_LIMIT: usize = 3;
const OLLAMA_TITLE_RETRY_LIMIT: usize = 2;
const PIXEL_TITLE_RETRY_LIMIT: usize = 3;
const TITLE_RETRY_BASE_DELAY_MS: u64 = 800;
const AI_IMAGE_CONCURRENCY_LIMIT: usize = 10;
const AI_IMAGE_RETRY_LIMIT: usize = 3;
const AI_IMAGE_RETRY_BASE_DELAY_MS: u64 = 1200;
const PIXEL_VISION_FALLBACK_MODEL: &str = "gpt-5.4-mini";
const PIXEL_VISION_FALLBACK_RETRY_LIMIT: usize = 2;

pub async fn run_materials_job(jobs: JobRegistry, job_id: String, request: MaterialsRequest) {
    if let Err(error) = materials_inner(&jobs, &job_id, request).await {
        let message = error_chain(&error);
        jobs.log(&job_id, "error", &message);
        jobs.fail(&job_id, message);
    }
}

pub async fn run_local_scene_job(jobs: JobRegistry, job_id: String, request: LocalSceneRequest) {
    if let Err(error) = local_scene_inner(&jobs, &job_id, request).await {
        let message = error_chain(&error);
        jobs.log(&job_id, "error", &message);
        jobs.fail(&job_id, message);
    }
}

async fn materials_inner(
    jobs: &JobRegistry,
    job_id: &str,
    mut request: MaterialsRequest,
) -> Result<()> {
    jobs.update(job_id, JobStatus::Running, 1, None);
    let source_root = PathBuf::from(&request.source_root);
    let portrait_root = PathBuf::from(&request.portrait_root);
    if !source_root.is_dir() {
        anyhow::bail!("源目录不存在: {}", source_root.display());
    }
    if (request.convert_originals || request.generate_ai_images)
        && portrait_root.as_os_str().is_empty()
    {
        anyhow::bail!("3:4 输出目录不能为空");
    }
    let title_excel_only =
        request.generate_copy && request.description_prompt_template.trim().is_empty();
    let needs_all_images =
        request.convert_originals || (request.generate_copy && !title_excel_only);
    let items = if needs_all_images {
        let mut items = collect_sku_images(&source_root)?;
        if let Some(max_items) = request.max_items.filter(|value| *value > 0) {
            items.truncate(max_items as usize);
        }
        if items.is_empty() {
            anyhow::bail!("源目录下没有可处理图片");
        }
        jobs.log(job_id, "info", &format!("发现 {} 张图片", items.len()));
        items
    } else {
        Vec::new()
    };

    let watermark = request
        .watermark_path
        .as_ref()
        .map(PathBuf::from)
        .filter(|path| path.is_file());
    let watermark_image = watermark
        .as_deref()
        .map(|path| load_watermark(path, DEFAULT_PORTRAIT_SIZE))
        .transpose()?
        .map(Arc::new);
    let image_client = if request.generate_ai_images {
        Some(ai_client_for_request(&request, "image")?)
    } else {
        None
    };
    let text_client = if request.generate_copy {
        Some(title_client_for_request(&mut request).await?)
    } else {
        None
    };
    let mut converted_success = 0usize;
    let mut converted_failed = 0usize;
    let title_excel_only =
        request.generate_copy && request.description_prompt_template.trim().is_empty();
    if request.convert_originals {
        let (success, failed) = convert_originals_batch(
            jobs,
            job_id,
            &items,
            &portrait_root,
            watermark_image.clone(),
        )
        .await?;
        converted_success = success;
        converted_failed = failed;
        if converted_success == 0 && converted_failed > 0 {
            anyhow::bail!("所有图片都处理失败，请检查源图片是否损坏或为空文件");
        }
        if image_client.is_none() && text_client.is_none() && !request.generate_copy {
            jobs.complete_with_result(
                job_id,
                Some(request.portrait_root),
                converted_success,
                converted_failed,
            );
            return Ok(());
        }
    }

    if title_excel_only {
        let client = text_client
            .as_ref()
            .context("未初始化文案 provider，无法生成标题")?;
        let title_items = collect_title_excel_items(&source_root, request.max_items)?;
        let Some(title_rows) =
            generate_title_rows_batch(jobs, job_id, client, &request, &title_items).await?
        else {
            return Ok(());
        };
        let result_path = write_title_excel(request.content_root.as_deref(), &title_rows)?;
        jobs.log(
            job_id,
            "info",
            &format!("标题 Excel 已生成: {}", result_path.display()),
        );
        jobs.complete_with_output(job_id, Some(result_path.display().to_string()));
        return Ok(());
    }

    if let Some(client) = &image_client {
        let mut ai_items = collect_first_sku_images(&source_root)?;
        if let Some(max_items) = request.max_items.filter(|value| *value > 0) {
            ai_items.truncate(max_items as usize);
        }
        if ai_items.is_empty() {
            anyhow::bail!("上传目录下没有可用于 AI 生成的首图");
        }
        jobs.log(
            job_id,
            "info",
            &format!(
                "开始 AI 图片生成，共 {} 个 SKU，最多 {} 个并发",
                ai_items.len(),
                AI_IMAGE_CONCURRENCY_LIMIT.min(ai_items.len().max(1))
            ),
        );
        run_ai_image_batch(jobs, job_id, client, &request, &ai_items, &portrait_root).await?;
    }

    if text_client.is_some() || request.generate_copy {
        for (index, (sku, image_path)) in items.iter().enumerate() {
            if jobs.is_cancelled(job_id) {
                jobs.log(job_id, "warn", "素材生成已取消");
                return Ok(());
            }
            if let Some(client) = &text_client {
                let title_sku = title_sku_for_item(sku, image_path);
                let title_prompt = render_prompt(
                    &request.title_prompt_template,
                    &title_sku,
                    &[image_path.as_path()],
                );
                let title = client
                    .generate_title_from_images(
                        &request.text_model,
                        &title_prompt,
                        &[image_path.as_path()],
                    )
                    .await
                    .with_context(|| format!("AI 标题生成失败: {title_sku}"))?;
                let mut copy = if request.description_prompt_template.trim().is_empty() {
                    CopyPayload {
                        title,
                        description: String::new(),
                        bullets: Vec::new(),
                    }
                } else {
                    let description_prompt = render_prompt(
                        &request.description_prompt_template,
                        &title_sku,
                        &[image_path.as_path()],
                    );
                    let mut copy = client
                        .generate_copy(&request.text_model, &description_prompt)
                        .await?;
                    if copy.title.trim().is_empty() {
                        copy.title = title;
                    }
                    copy
                };
                if copy.title.trim().is_empty() {
                    copy.title = title_sku.clone();
                }
                write_copy_files(request.content_root.as_deref(), &title_sku, &copy)?;
                jobs.log(job_id, "info", &format!("已生成文案: {title_sku}"));
            } else if request.generate_copy {
                write_copy_stub(request.content_root.as_deref(), sku)?;
            }
            let progress = (((index + 1) * 100) / items.len()).clamp(1, 99) as u8;
            jobs.update(job_id, JobStatus::Running, progress, None);
        }
    }
    if request.convert_originals {
        jobs.complete_with_result(
            job_id,
            Some(request.portrait_root),
            converted_success,
            converted_failed,
        );
    } else {
        let output_path = request
            .content_root
            .filter(|value| !value.trim().is_empty())
            .or_else(|| {
                (!request.portrait_root.trim().is_empty()).then_some(request.portrait_root)
            });
        jobs.complete_with_output(job_id, output_path);
    }
    Ok(())
}

async fn convert_originals_batch(
    jobs: &JobRegistry,
    job_id: &str,
    items: &[(String, PathBuf)],
    portrait_root: &Path,
    watermark: Option<Arc<RgbaImage>>,
) -> Result<(usize, usize)> {
    let jobs = jobs.clone();
    let job_id = job_id.to_string();
    let items = items.to_vec();
    let portrait_root = portrait_root.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let total = items.len().max(1);
        let processed = AtomicUsize::new(0);
        let success = AtomicUsize::new(0);
        let failed = AtomicUsize::new(0);
        jobs.log(
            &job_id,
            "info",
            &format!("开始并发生成 3:4 图片，共 {} 张", items.len()),
        );
        items.par_iter().for_each(|(sku, image_path)| {
            if jobs.is_cancelled(&job_id) {
                return;
            }
            let output = portrait_root.join(sku).join(format!(
                "{}_3x4.png",
                image_path
                    .file_stem()
                    .and_then(|value| value.to_str())
                    .unwrap_or("image")
            ));
            match create_portrait_variant_with_watermark(
                image_path,
                &output,
                DEFAULT_PORTRAIT_SIZE,
                watermark.as_deref(),
            ) {
                Ok(()) => {
                    success.fetch_add(1, Ordering::Relaxed);
                }
                Err(error) => {
                    failed.fetch_add(1, Ordering::Relaxed);
                    jobs.log(
                        &job_id,
                        "error",
                        &format!("跳过无法处理的图片 {}：{error}", image_path.display()),
                    );
                }
            }
            let done = processed.fetch_add(1, Ordering::Relaxed) + 1;
            if done == 1 || done == total || done.is_multiple_of(50) {
                let progress = ((done * 95) / total).clamp(1, 95) as u8;
                jobs.update(&job_id, JobStatus::Running, progress, None);
                jobs.log(&job_id, "info", &format!("已生成 3:4 图片 {done}/{total}"));
            }
        });
        if jobs.is_cancelled(&job_id) {
            jobs.log(&job_id, "warn", "素材生成已取消");
        } else {
            jobs.log(
                &job_id,
                "info",
                &format!(
                    "3:4 图片批量生成完成，成功 {} 张，失败 {} 张",
                    success.load(Ordering::Relaxed),
                    failed.load(Ordering::Relaxed)
                ),
            );
        }
        Ok((
            success.load(Ordering::Relaxed),
            failed.load(Ordering::Relaxed),
        ))
    })
    .await
    .context("3:4 图片生成线程失败")?
}

async fn generate_title_rows_batch(
    jobs: &JobRegistry,
    job_id: &str,
    client: &OpenAiCompatibleClient,
    request: &MaterialsRequest,
    items: &[(String, PathBuf)],
) -> Result<Option<Vec<ContentRow>>> {
    let total = items.len().max(1);
    let mut processed = 0usize;
    let mut success_count = 0usize;
    let mut failed_count = 0usize;
    let mut rows = vec![None; items.len()];
    let concurrency_limit = title_concurrency_limit(request).min(items.len().max(1));
    let retry_limit = title_retry_limit(request);
    jobs.log(
        job_id,
        "info",
        &format!(
            "开始并发生成标题，共 {} 张图片，最多 {} 个并发",
            items.len(),
            concurrency_limit
        ),
    );

    let mut next_index = 0usize;
    let mut pending = JoinSet::new();

    while next_index < items.len() && pending.len() < concurrency_limit {
        spawn_title_task(
            &mut pending,
            next_index,
            job_id,
            client,
            request,
            &items[next_index].0,
            &items[next_index].1,
            retry_limit,
        );
        next_index += 1;
    }

    while let Some(joined) = pending.join_next().await {
        let (index, row, warning) = joined.context("AI 标题生成任务异常退出")??;
        if jobs.is_cancelled(job_id) {
            jobs.log(job_id, "warn", "AI 标题生成已取消");
            return Ok(None);
        }
        processed += 1;
        if let Some(warning) = warning {
            jobs.log(job_id, "warn", &warning);
        }
        if let Some(row) = row {
            jobs.log(job_id, "info", &format!("已生成标题: {}", row.sku));
            rows[index] = Some(row);
            success_count += 1;
        } else {
            failed_count += 1;
        }
        let progress = ((processed * 99) / total).clamp(1, 99) as u8;
        jobs.update(job_id, JobStatus::Running, progress, None);

        if next_index < items.len() && !jobs.is_cancelled(job_id) {
            spawn_title_task(
                &mut pending,
                next_index,
                job_id,
                client,
                request,
                &items[next_index].0,
                &items[next_index].1,
                retry_limit,
            );
            next_index += 1;
        }
    }

    if success_count == 0 {
        anyhow::bail!("标题生成全部失败，请检查所选模型和 API 配置");
    }

    if failed_count > 0 {
        jobs.log(
            job_id,
            "warn",
            &format!(
                "标题生成完成，成功 {} 条，跳过失败 {} 条",
                success_count, failed_count
            ),
        );
    }

    Ok(Some(rows.into_iter().flatten().collect()))
}

async fn generate_title_row_with_retry(
    client: OpenAiCompatibleClient,
    model: String,
    pixel_vision_fallback: bool,
    title_template: String,
    title_sku: String,
    image_path: PathBuf,
    retry_limit: usize,
) -> Result<(ContentRow, Option<String>)> {
    let title_sku = title_sku.trim().to_string();
    let title_prompt = render_prompt(&title_template, &title_sku, &[image_path.as_path()]);
    let image_refs = [image_path.as_path()];
    let mut last_error = String::new();
    let mut switch_to_pixel_fallback = false;

    for attempt in 1..=retry_limit {
        match client
            .generate_title_bundle_from_images(&model, &title_prompt, &image_refs)
            .await
        {
            Ok(payload) if !payload.title.trim().is_empty() => {
                return Ok((
                    title_row(title_sku.clone(), payload),
                    (attempt > 1).then(|| {
                        format!(
                            "{} 第 {} 次重试后成功",
                            title_sku,
                            attempt - 1
                        )
                    }),
                ));
            }
            Ok(_) => {
                last_error = "接口返回空标题".to_string();
            }
            Err(error) => {
                last_error = error_chain(&error);
                if pixel_vision_fallback && is_missing_chat_content_error(&error) {
                    switch_to_pixel_fallback = true;
                    break;
                }
            }
        }
        if attempt < retry_limit {
            let delay_ms = title_retry_delay_ms(&title_sku, attempt);
            tokio::time::sleep(std::time::Duration::from_millis(delay_ms)).await;
        }
    }

    if pixel_vision_fallback && (switch_to_pixel_fallback || !last_error.is_empty()) {
        let primary_error = last_error.clone();
        for attempt in 1..=PIXEL_VISION_FALLBACK_RETRY_LIMIT {
            match client
                .generate_title_bundle_from_images(
                    PIXEL_VISION_FALLBACK_MODEL,
                    &title_prompt,
                    &image_refs,
                )
                .await
            {
                Ok(payload) if !payload.title.trim().is_empty() => {
                    return Ok((
                        title_row(title_sku.clone(), payload),
                        Some(format!(
                            "{title_sku} 主模型图片识别失败，已用 {PIXEL_VISION_FALLBACK_MODEL} 图片兜底并保留颜色。原始错误：{primary_error}"
                        )),
                    ));
                }
                Ok(_) => {
                    last_error = format!("{PIXEL_VISION_FALLBACK_MODEL} 图片兜底返回空标题");
                }
                Err(error) => {
                    last_error = format!(
                        "{PIXEL_VISION_FALLBACK_MODEL} 图片兜底失败：{}",
                        error_chain(&error)
                    );
                }
            }
            if attempt < PIXEL_VISION_FALLBACK_RETRY_LIMIT {
                let delay_ms = title_retry_delay_ms(&title_sku, attempt);
                tokio::time::sleep(std::time::Duration::from_millis(delay_ms)).await;
            }
        }
        last_error = format!("{primary_error}；{last_error}");
    }

    let fallback_prompt = format!(
        "{title_prompt}\n\n注意：图片识别接口多次失败，请根据货号和图片文件名尽量生成一个可用商品标题，只输出标题。"
    );
    match client
        .generate_title_bundle_from_text(&model, &fallback_prompt)
        .await
    {
        Ok(mut payload) if !payload.title.trim().is_empty() => {
            payload.product_color.clear();
            payload.color_name.clear();
            Ok((
                title_row(title_sku.clone(), payload),
                Some(format!(
                    "{title_sku} 图片识别失败，已用文本兜底生成标题。颜色列留空。原始错误：{last_error}"
                )),
            ))
        }
        Ok(_) => Err(anyhow::anyhow!(
            "AI 标题生成失败: {title_sku}: 图片识别重试失败：{last_error}；文本兜底返回空标题"
        )),
        Err(error) => Err(anyhow::anyhow!(
            "AI 标题生成失败: {title_sku}: 图片识别重试失败：{last_error}；文本兜底失败：{}",
            error_chain(&error)
        )),
    }
}

fn spawn_title_task(
    pending: &mut JoinSet<Result<(usize, Option<ContentRow>, Option<String>)>>,
    index: usize,
    job_id: &str,
    client: &OpenAiCompatibleClient,
    request: &MaterialsRequest,
    sku: &str,
    image_path: &Path,
    retry_limit: usize,
) {
    let client = client.clone();
    let model = request
        .title_model
        .clone()
        .unwrap_or_else(|| request.text_model.clone());
    let title_provider = request
        .title_provider
        .as_deref()
        .unwrap_or(&request.text_provider)
        .to_string();
    let pixel_vision_fallback = is_pixel_provider(&title_provider)
        && !model.eq_ignore_ascii_case(PIXEL_VISION_FALLBACK_MODEL);
    let title_template = request.title_prompt_template.clone();
    let title_sku = sku.trim().to_string();
    let image_path = image_path.to_path_buf();
    let cloud_request = request.clone();
    let task_id = job_id.to_string();
    pending.spawn(async move {
        let started_at = std::time::Instant::now();
        let image_id = title_sku.clone();
        let result = generate_title_row_with_retry(
            client,
            model,
            pixel_vision_fallback,
            title_template,
            title_sku,
            image_path,
            retry_limit,
        )
        .await;
        let (status, error_category) = match &result {
            Ok(_) => ("success", None),
            Err(error) => ("failed", Some(error_chain(error))),
        };
        record_title_call(
            &cloud_request,
            &task_id,
            &image_id,
            status,
            started_at.elapsed().as_millis() as u64,
            error_category.as_deref(),
        )
        .await;
        match result {
            Ok((row, warning)) => Ok((index, Some(row), warning)),
            Err(error) => Ok((index, None, Some(error_chain(&error)))),
        }
    });
}

fn title_concurrency_limit(request: &MaterialsRequest) -> usize {
    let provider = request
        .title_provider
        .as_deref()
        .unwrap_or(&request.text_provider);
    if is_ollama_provider(provider) {
        std::thread::available_parallelism()
            .map(|parallelism| parallelism.get().min(OLLAMA_TITLE_CONCURRENCY_LIMIT))
            .unwrap_or(OLLAMA_TITLE_CONCURRENCY_LIMIT)
            .max(2)
    } else {
        TITLE_CONCURRENCY_LIMIT.min(8)
    }
}

fn title_retry_delay_ms(sku: &str, attempt: usize) -> u64 {
    let jitter = sku.bytes().fold(0u64, |sum, byte| sum + byte as u64) % 700;
    TITLE_RETRY_BASE_DELAY_MS * 2u64.pow(attempt.saturating_sub(1) as u32) + jitter
}

async fn run_ai_image_batch(
    jobs: &JobRegistry,
    job_id: &str,
    client: &OpenAiCompatibleClient,
    request: &MaterialsRequest,
    items: &[(String, PathBuf)],
    portrait_root: &Path,
) -> Result<()> {
    let total = items.len().max(1);
    let concurrency_limit = AI_IMAGE_CONCURRENCY_LIMIT.min(total);
    let mut next_index = 0usize;
    let mut processed = 0usize;
    let mut pending = JoinSet::new();

    while next_index < items.len() && pending.len() < concurrency_limit {
        spawn_ai_image_task(
            &mut pending,
            jobs,
            job_id,
            client,
            request,
            portrait_root,
            &items[next_index],
        );
        next_index += 1;
    }

    while let Some(joined) = pending.join_next().await {
        let (sku, output) = joined.context("AI 图片生成任务异常退出")??;
        if jobs.is_cancelled(job_id) {
            jobs.log(job_id, "warn", "AI 图片生成已取消");
            pending.abort_all();
            return Ok(());
        }
        processed += 1;
        jobs.log(
            job_id,
            "info",
            &format!("已生成 AI 图片: {}", output.display()),
        );
        let progress = ((processed * 100) / total).clamp(1, 99) as u8;
        jobs.update(job_id, JobStatus::Running, progress, None);

        if next_index < items.len() && !jobs.is_cancelled(job_id) {
            spawn_ai_image_task(
                &mut pending,
                jobs,
                job_id,
                client,
                request,
                portrait_root,
                &items[next_index],
            );
            next_index += 1;
        }
        if jobs.is_cancelled(job_id) {
            jobs.log(job_id, "warn", &format!("{sku} 之后的 AI 图片生成已取消"));
            pending.abort_all();
            return Ok(());
        }
    }

    Ok(())
}

fn spawn_ai_image_task(
    pending: &mut JoinSet<Result<(String, PathBuf)>>,
    jobs: &JobRegistry,
    job_id: &str,
    client: &OpenAiCompatibleClient,
    request: &MaterialsRequest,
    portrait_root: &Path,
    item: &(String, PathBuf),
) {
    let jobs = jobs.clone();
    let job_id = job_id.to_string();
    let client = client.clone();
    let model = request.image_model.clone();
    let prompt_template = request.image_prompt_template.clone();
    let portrait_root = portrait_root.to_path_buf();
    let (sku, image_path) = item.clone();
    pending.spawn(async move {
        let output = portrait_root.join(&sku).join(format!(
            "{}_ai_portrait.png",
            image_path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("image")
        ));
        let prompt = render_prompt(&prompt_template, &sku, &[image_path.as_path()]);
        edit_image_with_retry(
            &jobs,
            &job_id,
            &client,
            &model,
            &prompt,
            &image_path,
            &output,
            &sku,
        )
        .await?;
        Ok((sku, output))
    });
}

async fn edit_image_with_retry(
    jobs: &JobRegistry,
    job_id: &str,
    client: &OpenAiCompatibleClient,
    model: &str,
    prompt: &str,
    image_path: &Path,
    output: &Path,
    sku: &str,
) -> Result<()> {
    for attempt in 1..=AI_IMAGE_RETRY_LIMIT {
        match client
            .edit_image_from_reference(model, prompt, image_path, output)
            .await
        {
            Ok(()) => return Ok(()),
            Err(error) => {
                let retryable = is_retryable_image_error(&error);
                let message = error_chain(&error);
                if retryable && attempt < AI_IMAGE_RETRY_LIMIT {
                    let delay_ms = ai_image_retry_delay_ms(sku, attempt);
                    jobs.log(
                        job_id,
                        "warn",
                        &format!(
                            "{sku} AI 图片生成请求中断，第 {attempt} 次失败，{}ms 后重试：{message}",
                            delay_ms
                        ),
                    );
                    tokio::time::sleep(std::time::Duration::from_millis(delay_ms)).await;
                    continue;
                }
                return Err(anyhow::anyhow!("{sku} AI 图片生成失败: {message}"));
            }
        }
    }
    anyhow::bail!("{sku} AI 图片生成失败")
}

fn ai_image_retry_delay_ms(sku: &str, attempt: usize) -> u64 {
    let jitter = sku.bytes().fold(0u64, |sum, byte| sum + byte as u64) % 900;
    AI_IMAGE_RETRY_BASE_DELAY_MS * 2u64.pow(attempt.saturating_sub(1) as u32) + jitter
}

fn title_retry_limit(request: &MaterialsRequest) -> usize {
    if is_ollama_provider(&request.text_provider) {
        OLLAMA_TITLE_RETRY_LIMIT
    } else if is_pixel_provider(&request.text_provider) {
        PIXEL_TITLE_RETRY_LIMIT
    } else {
        TITLE_RETRY_LIMIT
    }
}

async fn local_scene_inner(
    jobs: &JobRegistry,
    job_id: &str,
    request: LocalSceneRequest,
) -> Result<()> {
    jobs.update(job_id, JobStatus::Running, 1, None);
    let source_root = PathBuf::from(&request.source_root);
    let output_root = PathBuf::from(&request.output_root);
    let single_image_path = request
        .single_image
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from);
    if single_image_path.is_none() && !source_root.is_dir() {
        anyhow::bail!("源目录不存在: {}", source_root.display());
    }
    let mut items = if let Some(image_path) = single_image_path {
        if !image_path.is_file() {
            anyhow::bail!("鍗曞紶鍥剧墖涓嶅瓨鍦? {}", image_path.display());
        }
        let sku = image_path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("sku")
            .to_string();
        vec![(sku, image_path)]
    } else {
        collect_sku_images(&source_root)?
    };
    if let Some(max_items) = request.max_items.filter(|value| *value > 0) {
        items.truncate(max_items as usize);
    }
    if items.is_empty() {
        anyhow::bail!("源目录下没有可处理图片");
    }
    let scenes = if request.scene_ids.is_empty() {
        vec!["flat_full".to_string()]
    } else {
        request.scene_ids.clone()
    };
    let mockup_root = request
        .mockup_root
        .as_ref()
        .map(PathBuf::from)
        .filter(|path| path.is_dir());
    let canvas_size = parse_canvas_size(&request.aspect_ratio);
    let total = items.len() * scenes.len();
    let mut done = 0usize;
    for (sku, image_path) in &items {
        if jobs.is_cancelled(job_id) {
            jobs.log(job_id, "warn", "本地场景图任务已取消");
            return Ok(());
        }
        let product = image::open(image_path)
            .with_context(|| format!("无法打开图片 {}", image_path.display()))?;
        for scene_id in &scenes {
            let scene = render_scene(
                &product,
                canvas_size,
                scene_id,
                mockup_root.as_deref(),
                request.size_label.as_deref().unwrap_or(""),
            )?;
            let output = output_root.join(sku).join(format!(
                "{}_{}.png",
                image_path
                    .file_stem()
                    .and_then(|value| value.to_str())
                    .unwrap_or("image"),
                scene_id
            ));
            save_png(&scene, &output)?;
            jobs.log(
                job_id,
                "info",
                &format!("已生成场景图: {}", output.display()),
            );
            done += 1;
            let progress = ((done * 100) / total.max(1)).clamp(1, 99) as u8;
            jobs.update(job_id, JobStatus::Running, progress, None);
        }
    }
    jobs.complete_with_output(job_id, Some(request.output_root));
    Ok(())
}

fn create_portrait_variant_with_watermark(
    source_path: &Path,
    destination_path: &Path,
    size: (u32, u32),
    watermark: Option<&RgbaImage>,
) -> Result<()> {
    let original = image::open(source_path)
        .with_context(|| format!("无法打开图片 {}", source_path.display()))?;
    let foreground = original
        .resize(size.0, size.1, FilterType::Triangle)
        .to_rgba8();
    let background = fast_blurred_background(&original, size).to_rgba8();
    let mut canvas = background;
    let x = ((size.0 as i64 - foreground.width() as i64) / 2).max(0) as i64;
    let y = ((size.1 as i64 - foreground.height() as i64) / 2).max(0) as i64;
    imageops::overlay(&mut canvas, &foreground, x, y);
    if let Some(watermark) = watermark {
        apply_watermark(&mut canvas, watermark);
    }
    save_png(&DynamicImage::ImageRgba8(canvas), destination_path)
}

pub fn create_compressed_upload_copy(source_path: &Path, output_dir: &Path) -> Result<PathBuf> {
    let source_bytes = std::fs::read(source_path)
        .with_context(|| format!("Unable to read image {}", source_path.display()))?;
    let original = image::load_from_memory(&source_bytes)
        .with_context(|| format!("Unable to open image {}", source_path.display()))?;
    let resized = if original.width() > MAX_UPLOAD_WIDTH || original.height() > MAX_UPLOAD_HEIGHT {
        original.resize(MAX_UPLOAD_WIDTH, MAX_UPLOAD_HEIGHT, FilterType::Triangle)
    } else {
        original
    };
    std::fs::create_dir_all(output_dir)?;
    let stem = source_path
        .file_stem()
        .and_then(|v| v.to_str())
        .unwrap_or("image");
    let has_transparency = resized
        .as_rgba8()
        .map(|img| img.pixels().any(|p| p[3] < 255))
        .unwrap_or(false);
    if has_transparency {
        let destination = output_dir.join(format!("{stem}_compressed.png"));
        save_png(&resized, &destination)?;
        return Ok(destination);
    }
    let rgb = resized.to_rgb8();
    let mut quality = UPLOAD_INITIAL_JPEG_QUALITY;
    let encoded = loop {
        let mut bytes = Vec::new();
        JpegEncoder::new_with_quality(&mut bytes, quality).encode_image(&rgb)?;
        if bytes.len() <= UPLOAD_TARGET_BYTES || quality <= UPLOAD_MIN_JPEG_QUALITY {
            break bytes;
        }
        quality = quality.saturating_sub(4).max(UPLOAD_MIN_JPEG_QUALITY);
    };
    let destination = output_dir.join(format!("{stem}_compressed.jpg"));
    std::fs::write(&destination, encoded)?;
    Ok(destination)
}

pub fn create_watermarked_upload_copy(
    source_path: &Path,
    watermark_path: &Path,
    destination_path: &Path,
) -> Result<()> {
    let source_bytes = std::fs::read(source_path)
        .with_context(|| format!("无法读取图片 {}", source_path.display()))?;
    let original = image::load_from_memory(&source_bytes)
        .with_context(|| format!("无法打开图片 {}", source_path.display()))?;
    let mut canvas = original.to_rgba8();
    let watermark = load_watermark(watermark_path, (canvas.width(), canvas.height()))?;
    apply_watermark(&mut canvas, &watermark);
    save_png(&DynamicImage::ImageRgba8(canvas), destination_path)
}

fn render_scene(
    product: &DynamicImage,
    canvas_size: (u32, u32),
    scene_id: &str,
    mockup_root: Option<&Path>,
    size_label: &str,
) -> Result<DynamicImage> {
    let mut canvas = if let Some(mockup) = find_mockup(mockup_root, scene_id) {
        cover_resize(
            &image::open(&mockup).with_context(|| format!("无法打开模板 {}", mockup.display()))?,
            canvas_size,
        )
        .to_rgba8()
    } else {
        white_canvas(canvas_size)
    };
    match scene_id {
        "dual" | "headscarf_side" | "headscarf_back" => {
            paste_fit(
                &mut canvas,
                product,
                rect(canvas_size, 0.05, 0.14, 0.46, 0.84),
                -10.0,
            );
            paste_fit(
                &mut canvas,
                product,
                rect(canvas_size, 0.50, 0.08, 0.95, 0.92),
                5.0,
            );
        }
        "stack" | "bow_and_fold" => {
            paste_fit(
                &mut canvas,
                product,
                rect(canvas_size, 0.08, 0.20, 0.64, 0.82),
                -12.0,
            );
            paste_fit(
                &mut canvas,
                product,
                rect(canvas_size, 0.32, 0.12, 0.94, 0.88),
                7.0,
            );
        }
        "size_chart" => {
            paste_fit(
                &mut canvas,
                product,
                rect(canvas_size, 0.10, 0.08, 0.90, 0.76),
                0.0,
            );
            draw_simple_label(&mut canvas, size_label);
        }
        _ => {
            paste_fit(
                &mut canvas,
                product,
                rect(canvas_size, 0.08, 0.08, 0.92, 0.92),
                0.0,
            );
        }
    }
    Ok(DynamicImage::ImageRgba8(canvas))
}

fn collect_sku_images(root: &Path) -> Result<Vec<(String, PathBuf)>> {
    let mut result = Vec::new();
    for entry in root.read_dir()? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            let sku = entry.file_name().to_string_lossy().to_string();
            for image in list_sku_images(&path)? {
                result.push((sku.clone(), image));
            }
        }
    }
    if result.is_empty() {
        for image in list_sku_images(root)? {
            let sku = image
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("sku")
                .to_string();
            result.push((sku, image));
        }
    }
    result.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    Ok(result)
}

fn collect_title_excel_items(
    root: &Path,
    max_items: Option<i64>,
) -> Result<Vec<(String, PathBuf)>> {
    let mut items = collect_first_sku_images(root)?;
    if let Some(max_items) = max_items.filter(|value| *value > 0) {
        items.truncate(max_items as usize);
    }
    if items.is_empty() {
        anyhow::bail!("源目录下没有可用于生成标题的图片");
    }
    Ok(items)
}
fn collect_first_sku_images(root: &Path) -> Result<Vec<(String, PathBuf)>> {
    let mut result = Vec::new();
    for entry in root.read_dir()? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            let sku = entry.file_name().to_string_lossy().to_string();
            if let Some(image) = list_sku_images(&path)?
                .into_iter()
                .find(|image| !is_ai_generated_image(image))
            {
                result.push((sku, image));
            }
        }
    }
    if result.is_empty() {
        for image in list_sku_images(root)?
            .into_iter()
            .filter(|image| !is_ai_generated_image(image))
        {
            let sku = image
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("sku")
                .to_string();
            result.push((sku, image));
        }
    }
    result.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    Ok(result)
}

fn text_provider_key(request: &MaterialsRequest) -> Result<String> {
    if is_ollama_provider(&request.text_provider) {
        return Ok(String::new());
    }
    match secrets::get_secret(&secrets::provider_api_key_id(
        "text",
        &request.text_provider,
    )) {
        Ok(key) => Ok(key),
        Err(error) if request.text_provider == request.image_provider => secrets::get_secret(
            &secrets::provider_api_key_id("image", &request.image_provider),
        )
        .or(Err(error)),
        Err(error) => Err(error),
    }
}

async fn record_title_call(
    request: &MaterialsRequest,
    task_id: &str,
    image_id: &str,
    status: &str,
    duration_ms: u64,
    error_category: Option<&str>,
) {
    let provider = request
        .title_provider
        .as_deref()
        .unwrap_or(&request.text_provider);
    let Some(token) = request
        .cloud_auth_token
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return;
    };
    if !is_cloud_proxy_provider(provider) {
        return;
    }
    let cloud_base = request
        .title_base_url
        .as_deref()
        .unwrap_or(&request.text_base_url)
        .trim_end_matches('/');
    let payload = serde_json::json!({ "taskId": if task_id.is_empty() { "local-title-job" } else { task_id }, "imageId": image_id, "provider": provider, "model": request.title_model.as_deref().unwrap_or(&request.text_model), "status": status, "durationMs": duration_ms, "retryCount": 0, "errorCategory": error_category });
    let _ = reqwest::Client::new()
        .post(format!("{cloud_base}/ai/title-call-records"))
        .bearer_auth(token)
        .json(&payload)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await;
}

async fn title_client_for_request(
    request: &mut MaterialsRequest,
) -> Result<OpenAiCompatibleClient> {
    let provider = request
        .title_provider
        .as_deref()
        .unwrap_or(&request.text_provider);
    if !is_cloud_proxy_provider(provider) {
        return ai_client_for_request(request, "title");
    }
    let token = request
        .cloud_auth_token
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .context("?????????????? AI ??")?;
    let cloud_base = request
        .title_base_url
        .as_deref()
        .unwrap_or(&request.text_base_url)
        .trim_end_matches('/');
    let response = reqwest::Client::new()
        .get(format!("{cloud_base}/ai/title-client-config"))
        .bearer_auth(token)
        .send()
        .await
        .context("??????????")?;
    let status = response.status();
    let body: serde_json::Value = response.json().await.context("??????????")?;
    if !status.is_success() {
        anyhow::bail!(
            "?????? HTTP {}: {}",
            status.as_u16(),
            body.get("message")
                .and_then(|value| value.as_str())
                .unwrap_or("?????")
        );
    }
    let config = body.get("config").context("???????? config")?;
    let base_url = config
        .get("baseUrl")
        .and_then(|value| value.as_str())
        .context("???????? baseUrl")?;
    let api_key = config
        .get("apiKey")
        .and_then(|value| value.as_str())
        .context("???????? apiKey")?;
    if let Some(model) = config
        .get("model")
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        request.title_model = Some(model.to_string());
    }
    OpenAiCompatibleClient::new(base_url, api_key)
}

fn ai_client_for_request(request: &MaterialsRequest, kind: &str) -> Result<OpenAiCompatibleClient> {
    let is_image = kind == "image";
    let provider = if is_image {
        &request.image_provider
    } else {
        &request.text_provider
    };
    let base_url = if is_image {
        &request.image_base_url
    } else {
        &request.text_base_url
    };
    if is_cloud_proxy_provider(provider) {
        let token = request
            .cloud_auth_token
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .context("请先登录会员账号，再使用云端 AI 功能")?;
        return OpenAiCompatibleClient::new_cloud_proxy(base_url, token, kind);
    }
    if is_image {
        let key = secrets::get_secret(&secrets::provider_api_key_id(
            "image",
            &request.image_provider,
        ))
        .context("未找到图片 provider API Key，请先在设置中保存")?;
        return OpenAiCompatibleClient::new(&request.image_base_url, key);
    }
    let key =
        text_provider_key(request).context("未找到文案 provider API Key，请先在设置中保存")?;
    OpenAiCompatibleClient::new(&request.text_base_url, key)
}

fn cover_resize(image: &DynamicImage, size: (u32, u32)) -> DynamicImage {
    let (target_w, target_h) = size;
    let (w, h) = image.dimensions();
    let scale = (target_w as f32 / w as f32).max(target_h as f32 / h as f32);
    let resized_w = (w as f32 * scale).ceil() as u32;
    let resized_h = (h as f32 * scale).ceil() as u32;
    let resized = image.resize(resized_w, resized_h, FilterType::Triangle);
    let x = resized_w.saturating_sub(target_w) / 2;
    let y = resized_h.saturating_sub(target_h) / 2;
    resized.crop_imm(x, y, target_w, target_h)
}

fn fast_blurred_background(image: &DynamicImage, size: (u32, u32)) -> DynamicImage {
    let small = (size.0 / 4, size.1 / 4);
    cover_resize(image, small)
        .blur(6.0)
        .grayscale()
        .resize_exact(size.0, size.1, FilterType::Triangle)
}

fn paste_fit(
    canvas: &mut RgbaImage,
    product: &DynamicImage,
    area: (u32, u32, u32, u32),
    rotate_deg: f32,
) {
    let (x0, y0, x1, y1) = area;
    let max_w = x1.saturating_sub(x0).max(1);
    let max_h = y1.saturating_sub(y0).max(1);
    let mut layer = product.resize(max_w, max_h, FilterType::Lanczos3);
    if rotate_deg.abs() > f32::EPSILON {
        layer = rotate_nearest_90(layer, rotate_deg);
    }
    let rgba = layer.to_rgba8();
    let x = x0 as i64 + ((max_w as i64 - rgba.width() as i64) / 2).max(0);
    let y = y0 as i64 + ((max_h as i64 - rgba.height() as i64) / 2).max(0);
    imageops::overlay(canvas, &rgba, x, y);
}

fn rotate_nearest_90(image: DynamicImage, rotate_deg: f32) -> DynamicImage {
    if rotate_deg > 45.0 {
        image.rotate90()
    } else if rotate_deg < -45.0 {
        image.rotate270()
    } else {
        image
    }
}

fn load_watermark(watermark_path: &Path, canvas_size: (u32, u32)) -> Result<RgbaImage> {
    let watermark_bytes = std::fs::read(watermark_path)
        .with_context(|| format!("无法读取水印 {}", watermark_path.display()))?;
    let watermark = image::load_from_memory(&watermark_bytes)
        .with_context(|| format!("无法打开水印 {}", watermark_path.display()))?
        .to_rgba8();
    let max_width = (canvas_size.0 as f32 * 0.18).max(1.0) as u32;
    let watermark = if watermark.width() > max_width {
        let ratio = max_width as f32 / watermark.width() as f32;
        imageops::resize(
            &watermark,
            max_width,
            (watermark.height() as f32 * ratio).max(1.0) as u32,
            FilterType::Triangle,
        )
    } else {
        watermark
    };
    Ok(watermark)
}

fn apply_watermark(canvas: &mut RgbaImage, watermark: &RgbaImage) {
    let margin = 36u32;
    let x = canvas
        .width()
        .saturating_sub(watermark.width())
        .saturating_sub(margin) as i64;
    let y = canvas
        .height()
        .saturating_sub(watermark.height())
        .saturating_sub(margin) as i64;
    imageops::overlay(canvas, watermark, x, y);
}

fn white_canvas(size: (u32, u32)) -> RgbaImage {
    ImageBuffer::from_pixel(size.0, size.1, Rgba([255, 255, 255, 255]))
}

fn rect(size: (u32, u32), x0: f32, y0: f32, x1: f32, y1: f32) -> (u32, u32, u32, u32) {
    (
        (size.0 as f32 * x0) as u32,
        (size.1 as f32 * y0) as u32,
        (size.0 as f32 * x1) as u32,
        (size.1 as f32 * y1) as u32,
    )
}

fn draw_simple_label(canvas: &mut RgbaImage, label: &str) {
    if label.trim().is_empty() {
        return;
    }
    let y = (canvas.height() as f32 * 0.84) as u32;
    let x0 = (canvas.width() as f32 * 0.16) as u32;
    let x1 = (canvas.width() as f32 * 0.84) as u32;
    for x in x0..x1 {
        for dy in 0..3 {
            if y + dy < canvas.height() {
                canvas.put_pixel(x, y + dy, Rgba([60, 70, 82, 255]));
            }
        }
    }
}

fn find_mockup(mockup_root: Option<&Path>, scene_id: &str) -> Option<PathBuf> {
    let root = mockup_root?;
    [
        root.join(format!("{scene_id}.jpg")),
        root.join(format!("{scene_id}.png")),
        root.join(format!("{scene_id}.jpeg")),
        root.join(format!("{scene_id}.webp")),
        root.join(scene_id).join("base.jpg"),
        root.join(scene_id).join("base.png"),
        root.join(scene_id).join("mockup.jpg"),
        root.join(scene_id).join("mockup.png"),
        root.join(scene_id).join("left.jpg"),
        root.join(scene_id).join("left.png"),
        root.join("_default.jpg"),
        root.join("_default.png"),
    ]
    .into_iter()
    .find(|path| path.is_file())
}

fn parse_canvas_size(aspect_ratio: &str) -> (u32, u32) {
    match aspect_ratio.trim().replace('：', ":").as_str() {
        "1:1" => (1200, 1200),
        "4:3" => (1600, 1200),
        "16:9" => (1600, 900),
        "2:3" => (1200, 1800),
        "9:16" => (1080, 1920),
        _ => DEFAULT_PORTRAIT_SIZE,
    }
}

fn save_png(image: &DynamicImage, path: &Path) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let rgba = image.to_rgba8();
    let file =
        std::fs::File::create(path).with_context(|| format!("无法写入图片 {}", path.display()))?;
    let writer = std::io::BufWriter::new(file);
    PngEncoder::new_with_quality(writer, CompressionType::Fast, PngFilterType::NoFilter)
        .write_image(
            rgba.as_raw(),
            rgba.width(),
            rgba.height(),
            ExtendedColorType::Rgba8,
        )?;
    Ok(())
}

fn write_copy_stub(content_root: Option<&str>, sku: &str) -> Result<()> {
    let Some(content_root) = content_root.filter(|value| !value.trim().is_empty()) else {
        return Ok(());
    };
    let dir = PathBuf::from(content_root).join(sku);
    std::fs::create_dir_all(&dir)?;
    let json = serde_json::json!({
        "sku": sku,
        "title": "",
        "description": "",
        "bullets": []
    });
    std::fs::write(
        dir.join(format!("{sku}_content.json")),
        serde_json::to_string_pretty(&json)?,
    )?;
    std::fs::write(
        dir.join(format!("{sku}_content.txt")),
        "标题：\n\n描述：\n\n卖点：\n",
    )?;
    Ok(())
}

fn write_copy_files(content_root: Option<&str>, sku: &str, payload: &CopyPayload) -> Result<()> {
    let Some(content_root) = content_root.filter(|value| !value.trim().is_empty()) else {
        anyhow::bail!("文案输出目录不能为空");
    };
    let dir = PathBuf::from(content_root).join(sku);
    std::fs::create_dir_all(&dir)?;
    let json = serde_json::json!({
        "sku": sku,
        "title": payload.title,
        "description": payload.description,
        "bullets": payload.bullets
    });
    std::fs::write(
        dir.join(format!("{sku}_content.json")),
        serde_json::to_string_pretty(&json)?,
    )?;
    let mut lines = vec![
        format!("标题：{}", payload.title),
        String::new(),
        "描述：".into(),
        payload.description.clone(),
        String::new(),
        "卖点：".into(),
    ];
    for (index, bullet) in payload.bullets.iter().enumerate() {
        lines.push(format!("{}. {}", index + 1, bullet));
    }
    std::fs::write(dir.join(format!("{sku}_content.txt")), lines.join("\n"))?;
    Ok(())
}

fn write_title_excel(content_root: Option<&str>, rows: &[ContentRow]) -> Result<PathBuf> {
    let Some(content_root) = content_root.filter(|value| !value.trim().is_empty()) else {
        anyhow::bail!("标题输出目录不能为空");
    };
    if rows.is_empty() {
        anyhow::bail!("没有生成任何标题，无法写入 Excel");
    }
    let timestamp = chrono::Local::now().format("%Y%m%d_%H%M%S");
    let output = PathBuf::from(content_root).join(format!("ozon_titles_{timestamp}.xlsx"));
    excel::write_upload_rows(&output, rows)?;
    Ok(output)
}

fn title_sku_for_item(sku: &str, image_path: &Path) -> String {
    if !sku.trim().is_empty() {
        return sku.trim().to_string();
    }
    image_file_stem(image_path)
}
fn image_file_stem(path: &Path) -> String {
    path.file_stem()
        .and_then(|value| value.to_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("sku")
        .to_string()
}

fn title_row(sku: String, payload: TitlePayload) -> ContentRow {
    ContentRow {
        sku,
        title: payload.title.trim().to_string(),
        product_color: payload.product_color.trim().to_string(),
        color_name: payload.color_name.trim().to_string(),
        description: String::new(),
        rich_json: String::new(),
    }
}

fn error_chain(error: &anyhow::Error) -> String {
    error
        .chain()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join(": ")
}

fn render_prompt(template: &str, sku: &str, images: &[&Path]) -> String {
    let image_names = images
        .iter()
        .filter_map(|path| path.file_name().and_then(|s| s.to_str()))
        .collect::<Vec<_>>()
        .join(", ");
    template
        .replace("{sku}", sku)
        .replace("{folder_name}", sku)
        .replace("{image_count}", &images.len().to_string())
        .replace("{image_names}", &image_names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_known_canvas_sizes() {
        assert_eq!(parse_canvas_size("1:1"), (1200, 1200));
        assert_eq!(parse_canvas_size("3:4"), (1200, 1600));
    }

    #[test]
    fn no_mockup_without_root() {
        assert!(find_mockup(None, "flat_full").is_none());
    }

    #[test]
    fn title_retry_delay_uses_backoff_and_sku_jitter() {
        let first = title_retry_delay_ms("SKU-A", 1);
        let second = title_retry_delay_ms("SKU-A", 2);
        assert!((TITLE_RETRY_BASE_DELAY_MS..TITLE_RETRY_BASE_DELAY_MS + 700).contains(&first));
        assert_eq!(second - first, TITLE_RETRY_BASE_DELAY_MS);
        assert_ne!(first, title_retry_delay_ms("SKU-B", 1));
    }

    #[test]
    fn title_excel_items_select_one_source_image_per_sku() {
        let root =
            std::env::temp_dir().join(format!("ozon-sjsq-title-items-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("SKU-A")).unwrap();
        std::fs::create_dir_all(root.join("SKU-B")).unwrap();
        std::fs::write(root.join("SKU-A").join("01.jpg"), b"image").unwrap();
        std::fs::write(root.join("SKU-A").join("02.jpg"), b"image").unwrap();
        std::fs::write(root.join("SKU-B").join("01.jpg"), b"image").unwrap();

        let items = collect_title_excel_items(&root, None).unwrap();

        assert_eq!(items.len(), 2);
        assert_eq!(items[0].0, "SKU-A");
        assert_eq!(items[1].0, "SKU-B");
        let _ = std::fs::remove_dir_all(root);
    }
    #[test]
    fn title_generation_uses_sku_folder_name_not_image_stem() {
        let image_path = std::path::Path::new("ZB5g1mYDfw/ZB5g1mYDfw_09.gif");

        assert_eq!(title_sku_for_item("ZB5g1mYDfw", image_path), "ZB5g1mYDfw");
    }

    #[test]
    fn watermarked_upload_copy_reads_image_bytes_without_extension() {
        let root =
            std::env::temp_dir().join(format!("ozon-sjsq-watermark-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let source = root.join("source.img");
        let watermark = root.join("watermark.img");
        let output = root.join("output.png");
        save_png(
            &DynamicImage::ImageRgba8(ImageBuffer::from_pixel(8, 8, Rgba([240, 240, 240, 255]))),
            &source,
        )
        .unwrap();
        save_png(
            &DynamicImage::ImageRgba8(ImageBuffer::from_pixel(2, 2, Rgba([20, 20, 20, 180]))),
            &watermark,
        )
        .unwrap();

        create_watermarked_upload_copy(&source, &watermark, &output).unwrap();

        assert!(output.is_file());
        let _ = std::fs::remove_dir_all(root);
    }
}
