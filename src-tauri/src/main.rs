#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod device;
mod failure;
#[cfg(target_os = "macos")]
mod menu;
mod protocol;
mod state;

use snugg_core::library::Library;
use tauri::window::Color;
use tauri::{DragDropEvent, Emitter, Manager, Theme, WindowEvent};

use crate::state::{App, lock};

fn main() {
    tauri::Builder::default()
        // Two processes writing to one vault would be trouble.
        .plugin(tauri_plugin_single_instance::init(|handle, _, _| {
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("snugg", |context, request, responder| {
            let handle = context.app_handle().clone();
            std::thread::spawn(move || responder.respond(protocol::respond(&handle, &request)));
        })
        .setup(|app| {
            // Development builds can use a scratch folder instead of real vaults.
            let scratch = std::env::var_os("SNUGG_DATA_DIR").filter(|_| cfg!(debug_assertions));
            let root = match scratch {
                Some(scratch) => scratch.into(),
                None => app.path().app_data_dir()?,
            };
            let library = Library::new(&root)?;
            if let Some(window) = app.get_webview_window("main") {
                // Match the page before it loads, so nothing flashes.
                let theme = library.settings().theme;
                let _ = window.set_theme(commands::frame_theme(&theme));
                let system = window.theme().is_ok_and(|t| t == Theme::Dark);
                if theme == "dark" || (theme == "system" && system) {
                    window.set_background_color(Some(Color(0x21, 0x1f, 0x1c, 0xff)))?;
                }
            }
            #[cfg(target_os = "macos")]
            app.set_menu(menu::build(app.handle())?)?;
            #[cfg(feature = "updater")]
            if let (Some(repository), Some(key)) =
                (commands::REPOSITORY, option_env!("SNUGG_UPDATE_KEY"))
            {
                let feed = format!("{repository}/releases/latest/download/latest.json");
                let updater = tauri_plugin_updater::Builder::new().pubkey(key);
                app.handle().plugin(updater.build())?;
                // The address is only used when someone asks for an update.
                app.manage(commands::Feed(feed.parse()?));
            }
            app.manage(App::new(library));
            state::start_background_work(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.state::<App>();
            if let WindowEvent::Focused(false) = event {
                app.lock_on_blur(window.app_handle());
            }
            let WindowEvent::DragDrop(event) = event else { return };
            if app.vault().is_err() {
                return;
            }
            // Paths stay here. The interface only hears that something is hovering.
            let _ = match event {
                DragDropEvent::Enter { .. } => window.emit("drag", true),
                DragDropEvent::Leave => window.emit("drag", false),
                DragDropEvent::Drop { paths, .. } => {
                    *lock(&app.dropped) = paths.clone();
                    window.emit("drag", false).and_then(|()| window.emit("dropped", paths.len()))
                }
                _ => Ok(()),
            };
        })
        .invoke_handler(tauri::generate_handler![
            commands::launch,
            commands::password_strength,
            commands::create_vault,
            commands::unlock,
            commands::unlock_with_device,
            commands::device_unlock,
            commands::set_device_unlock,
            commands::lock_vault,
            commands::active,
            commands::find_in_drive,
            commands::find_in_folder,
            commands::open_found,
            commands::remove_vault,
            commands::overview,
            commands::list_items,
            commands::item,
            commands::text_preview,
            commands::secret,
            commands::reveal,
            commands::copy_field,
            commands::copy_text,
            commands::update_item,
            commands::set_favorite,
            commands::trash_items,
            commands::restore_items,
            commands::purge_items,
            commands::empty_trash,
            commands::create_note,
            commands::save_note,
            commands::create_secret,
            commands::save_secret,
            commands::restore_version,
            commands::create_collection,
            commands::rename_collection,
            commands::delete_collection,
            commands::set_membership,
            commands::set_thumbnail,
            commands::import_files,
            commands::import_dropped,
            commands::export_items,
            commands::back_up,
            commands::google,
            commands::connect_google,
            commands::cancel_google,
            commands::disconnect_google,
            commands::sync_status,
            commands::sync_now,
            commands::set_sync,
            commands::save_preferences,
            commands::google_client_id,
            commands::set_google_client,
            commands::rename_vault,
            commands::change_password,
            commands::reset_password,
            commands::new_recovery_key,
            commands::save_recovery_key,
            commands::generate_password,
            commands::settle,
            commands::duplicate_items,
            commands::import_folder,
            commands::cancel_import,
            commands::storage,
            commands::check_vault,
            commands::set_pinned,
            commands::free_up,
            commands::show_vault_folder,
            commands::open_link,
            commands::full_screen,
            commands::update_app,
            commands::sync_activity
        ])
        .run(tauri::generate_context!())
        .expect("Snugg couldn't start");
}
