use std::sync::{mpsc, OnceLock};
use tauri::AppHandle;

use crate::desktop::{run_menu_action, MenuAction};

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C" {
    fn set_pet_overlay(window: *mut std::ffi::c_void, enabled: bool);
    fn install_pet_dock_menu() -> bool;
}

pub fn set_overlay(window: &tauri::WebviewWindow, enabled: bool) -> tauri::Result<()> {
    let (tx, rx) = mpsc::channel();
    let target = window.clone();
    window.run_on_main_thread(move || {
        let result = target.ns_window().map(|native| {
            // SAFETY: `run_on_main_thread` executes on the AppKit main thread while `target` retains the live window.
            unsafe { set_pet_overlay(native, enabled) };
        });
        let _ = tx.send(result);
    })?;
    rx.recv()
        .map_err(|_| tauri::Error::FailedToReceiveMessage)?
}

pub fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
    // Setup runs on the AppKit main thread, after Tao installs its delegate.
    if !unsafe { install_pet_dock_menu() } {
        eprintln!("Не удалось зарегистрировать меню Dock питомца");
    }
}

fn apply(action: MenuAction) {
    if let Some(app) = APP.get() {
        if let Err(error) = run_menu_action(app, action) {
            eprintln!("Ошибка действия в меню Dock: {error}");
        }
    }
}

#[no_mangle]
extern "C" fn pet_dock_settings() {
    apply(MenuAction::Settings);
}

#[no_mangle]
extern "C" fn pet_dock_show() {
    apply(MenuAction::Show);
}

#[no_mangle]
extern "C" fn pet_dock_disable_pass_through() {
    apply(MenuAction::DisablePassThrough);
}

#[no_mangle]
extern "C" fn pet_dock_reset() {
    apply(MenuAction::Reset);
}
