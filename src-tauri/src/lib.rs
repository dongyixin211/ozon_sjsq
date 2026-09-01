mod core;

use core::{cloud_cache::CloudCache, db::Database, jobs::JobRegistry};
use std::sync::Mutex;
use tauri::Manager;

pub struct AppState {
    pub db: Mutex<Database>,
    pub cloud_cache: Mutex<CloudCache>,
    pub jobs: JobRegistry,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let db = Database::open(app.handle())?;
            let cloud_cache = CloudCache::open(app.handle())?;
            let db_path = db.path();
            let jobs = db.list_jobs().unwrap_or_default();
            let job_registry = JobRegistry::with_persistence(db_path.clone(), jobs, Vec::new());
            app.handle().manage(AppState {
                db: Mutex::new(db),
                cloud_cache: Mutex::new(cloud_cache),
                jobs: job_registry.clone(),
            });
            let scheduler =
                core::auto_listing_scheduler::AutoListingScheduler::new(db_path.clone());
            app.handle().manage(scheduler.clone());
            scheduler.start(app.handle().clone());
            core::gallery_upload::resume_pending_upload_jobs(db_path, job_registry);
            core::local_assistant::start(app.handle().clone());
            core::cloud_bridge::start_outbox_worker(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            core::commands::load_app_state,
            core::commands::get_device_fingerprint,
            core::commands::save_settings,
            core::commands::save_provider_secrets,
            core::commands::save_xiaoqian_api_key,
            core::commands::save_shop,
            core::commands::delete_shop,
            core::commands::list_templates,
            core::commands::save_template,
            core::commands::delete_template,
            core::commands::test_ozon_connection,
            core::commands::get_shop_upload_quota,
            core::commands::scheduler_status,
            core::commands::run_auto_listing_plan_now,
            core::commands::pause_auto_listing_plan,
            core::commands::list_ozon_products,
            core::commands::list_categories,
            core::commands::list_products_by_category,
            core::commands::list_product_analytics,
            core::commands::merge_product_cards,
            core::commands::get_product_info,
            core::commands::get_product_info_by_product_ids,
            core::commands::list_color_sample_products,
            core::commands::update_color_sample_product,
            core::commands::get_product_attributes,
            core::commands::get_category_attributes,
            core::commands::get_attribute_values,
            core::commands::update_product_attributes,
            core::commands::get_product_description,
            core::commands::get_product_stocks,
            core::commands::list_warehouses,
            core::commands::get_import_info,
            core::commands::import_products,
            core::commands::update_category_products,
            core::commands::list_actions,
            core::commands::list_action_products,
            core::commands::list_action_candidates,
            core::commands::activate_action_products,
            core::commands::deactivate_action_products,
            core::commands::deactivate_all_action_products,
            core::commands::update_stocks,
            core::commands::update_prices,
            core::commands::generate_barcodes,
            core::commands::start_batch_upload,
            core::commands::preflight_multi_variant_upload,
            core::commands::start_multi_variant_upload,
            core::commands::start_auto_listing,
            core::commands::start_local_mockup_render,
            core::commands::read_local_mockup_result,
            core::commands::start_listing_image_repair,
            core::commands::preflight_materials,
            core::commands::preflight_batch_upload,
            core::commands::preflight_listed_update,
            core::commands::start_listed_update,
            core::commands::reserve_order_shipping_labels,
            core::commands::download_order_shipping_labels,
            core::commands::start_order_documents,
            core::commands::save_shop_seller_cookie,
            core::commands::sync_ozon_browser_cookie,
            core::commands::list_ozon_cookie_subjects,
            core::commands::list_order_postings,
            core::commands::list_saved_order_postings,
            core::commands::ship_order_posting,
            core::commands::start_follow_sync,
            core::commands::start_follow_automation,
            core::commands::start_listing_maintenance,
            core::commands::start_materials_job,
            core::commands::scan_gallery_upload_files,
            core::commands::start_gallery_upload_job,
            core::commands::list_ai_models,
            core::commands::rename_material_images,
            core::commands::start_local_scene_job,
            core::commands::start_demo_job,
            core::commands::list_jobs,
            core::commands::list_job_logs,
            core::commands::cancel_job,
            core::commands::create_upload_template,
            core::commands::analyze_sku_folder,
            core::commands::build_import_preview,
            core::commands::open_path,
            core::commands::open_url,
            core::commands::pick_directory,
            core::commands::pick_file,
            core::commands::pick_image_files,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ozon SJSQ");
}
