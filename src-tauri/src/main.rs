#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

mod desktop;
#[cfg(target_os = "linux")]
mod linux_presentation;
mod mengji;
#[cfg(target_os = "macos")]
mod dock_menu;
#[cfg(windows)]
mod game_mode;
#[cfg(windows)]
mod windows_autostart;
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
mod pet_input;
mod updater;
mod voice;

fn main() {
    #[cfg(target_os = "linux")]
    {
        // Virtual GPUs can corrupt paths and controls with Skia's GPU rasterizer.
        if std::env::var_os("WEBKIT_SKIA_ENABLE_CPU_RENDERING").is_none() {
            std::env::set_var("WEBKIT_SKIA_ENABLE_CPU_RENDERING", "1");
        }
        // X11 presents frames through GTK/Cairo. Select this mode before any WebView
        // is created, as changing the compositing policy mid-load can kill WebKit.
        if !pet_input::linux::is_wayland()
            && std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none()
        {
            std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
        }
    }

    #[cfg(windows)]
    {
        let panic_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            game_mode::log_startup("panic", info);
            game_mode::request_startup_retry();
            panic_hook(info);
        }));
        if let Err(error) = game_mode::prepare_startup() {
            game_mode::fail_startup("prepare game mode", &error);
        }
        game_mode::log_startup("Tauri build", "begin");
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            desktop::focus_existing(app);
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        voice::arm_from_hotkey(app);
                    }
                })
                .build(),
        );
    #[cfg(not(windows))]
    let builder = builder.plugin(tauri_plugin_autostart::init(
        tauri_plugin_autostart::MacosLauncher::LaunchAgent,
        None,
    ));
    #[cfg(windows)]
    let builder = builder.device_event_filter(tauri::DeviceEventFilter::Always);

    let build = builder
        .setup(|app| {
            #[cfg(windows)]
            game_mode::log_startup("desktop setup", "begin");
            let result = desktop::setup(app);
            mengji::init(app.handle());
            voice::init(app.handle());
            #[cfg(desktop)]
            {
                use tauri_plugin_global_shortcut::GlobalShortcutExt;
                if let Err(error) = app.global_shortcut().register("Ctrl+Alt+Space") {
                    eprintln!("Не удалось зарегистрировать горячую клавишу голоса: {error}");
                }
            }
            if result.is_ok() {
                if let Err(error) = desktop::show_settings(app.handle()) {
                    eprintln!("Не удалось открыть панель Mengji × YIERBUBU: {error}");
                }
            }
            #[cfg(windows)]
            {
                if let Err(error) = &result {
                    game_mode::fail_startup("desktop setup", error.as_ref());
                }
                game_mode::finish_startup();
                game_mode::log_startup("desktop setup", "ok");
            }
            result
        })
        .invoke_handler(tauri::generate_handler![
            desktop::get_pet_settings,
            desktop::set_pet_preference,
            desktop::set_autostart,
            desktop::open_pet_settings,
            desktop::open_pet_menu,
            desktop::start_pet_dragging,
            updater::check_for_updates,
            updater::get_update_state,
            updater::install_pending_update,
            updater::dismiss_update,
            updater::ignore_current_update_version,
            mengji::get_mengji_state,
            mengji::start_work_task,
            mengji::finish_work_task,
            mengji::cancel_work_task,
            mengji::buy_shop_item,
            mengji::use_shop_item,
            mengji::set_active_pet,
            mengji::get_weather_state,
            mengji::open_weather_detail,
            mengji::save_weather_state,
            mengji::add_custom_pet,
            mengji::get_custom_pet_image,
            mengji::remove_custom_pet,
            mengji::reset_progress,
            voice::get_voice_state,
            voice::set_voice_settings,
            voice::set_voice_listening,
            voice::run_voice_command,
            voice::cancel_voice_timer,
            voice::cancel_power_timer,
            voice::clear_voice_history,
            voice::get_voice_devices,
            voice::open_voice_widgets,
            voice::hide_voice_widgets,
            voice::open_voice_panel,
            voice::voice_hotkey,
            #[cfg(target_os = "linux")]
            linux_presentation::present_pet_frame,
            #[cfg(windows)]
            game_mode::restart_in_game_mode,
            #[cfg(any(windows, target_os = "macos"))]
            desktop::pet_menu_state,
            #[cfg(any(windows, target_os = "macos"))]
            desktop::close_pet_menu,
            #[cfg(target_os = "macos")]
            desktop::set_macos_input,
        ])
        .on_window_event(|window, event| {
            #[cfg(any(windows, target_os = "macos"))]
            if window.label() == "pet-menu" {
                match event {
                    tauri::WindowEvent::Focused(true) => {
                        desktop::note_pet_menu_focus(window.app_handle());
                    }
                    tauri::WindowEvent::Focused(false) => {
                        if desktop::should_destroy_pet_menu_on_blur(window.app_handle()) {
                            let app = window.app_handle().clone();
                            tauri::async_runtime::spawn_blocking(move || {
                                desktop::destroy_pet_menu(&app);
                            });
                        }
                    }
                    _ => {}
                }
            }
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::Moved(position) => {
                        desktop::remember_position(window.app_handle(), *position);
                    }
                    tauri::WindowEvent::CloseRequested { .. } => window.app_handle().exit(0),
                    _ => {}
                }
            }
            #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
            if window.label() == "settings" {
                match event {
                    tauri::WindowEvent::Focused(focused) => {
                        desktop::set_settings_focus(window.app_handle(), *focused);
                    }
                    tauri::WindowEvent::Destroyed => {
                        desktop::set_settings_focus(window.app_handle(), false);
                    }
                    _ => {}
                }
            }
            if window.label() == "update" {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        if updater::is_busy(window.app_handle()) {
                            api.prevent_close();
                        }
                    }
                    tauri::WindowEvent::Destroyed => {
                        updater::on_update_window_destroyed(window.app_handle());
                    }
                    _ => {}
                }
            }
        })
        .build(tauri::generate_context!());
    #[cfg(windows)]
    let app = build.unwrap_or_else(|error| game_mode::fail_startup("Tauri build", &error));
    #[cfg(windows)]
    game_mode::log_startup("Tauri build", "ok");
    #[cfg(not(windows))]
    let app = build.expect("failed to build Mengji × YIERBUBU");
    #[cfg(target_os = "macos")]
    let app = desktop::with_launch_policy(app);
    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } = &event
        {
            if !has_visible_windows || desktop::pet_needs_recovery(app) {
                desktop::focus_existing(app);
            }
        }
        if matches!(event, tauri::RunEvent::Exit) {
            voice::shutdown(app);
            #[cfg(windows)]
            desktop::shutdown_windows_topmost(app);
            #[cfg(windows)]
            if let Some(input) = app.try_state::<pet_input::PetInput>() {
                input.stop();
            }
            #[cfg(target_os = "macos")]
            pet_input::macos::stop();
            #[cfg(target_os = "linux")]
            if let Some(input) = app.try_state::<pet_input::linux::PetInput>() {
                input.stop();
            }
            desktop::flush_settings(app);
        }
    });
}
