use serde::Serialize;
use tauri::AppHandle;

pub const UPDATE_CHECK_MESSAGE: &str = "Автоматическая проверка обновлений для этой сборки пока не подключена: Mengji × YIERBUBU распространяется отдельным установщиком. Следите за новыми версиями на странице проекта.";
pub const UPDATE_INSTALL_MESSAGE: &str = "Установка обновлений из приложения отключена. Чтобы обновить Mengji × YIERBUBU, скачайте новый установщик.";

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
#[allow(dead_code)]
pub enum ManualCheckResult {
    UpToDate,
    Available { version: String },
    Failed { message: String },
    Disabled { message: String },
}

/// The unified build does not reuse YIERBUBU's signed release feed, so the
/// update check is informational only and never downloads or installs anything.
#[tauri::command]
pub fn check_for_updates() -> ManualCheckResult {
    ManualCheckResult::Disabled {
        message: UPDATE_CHECK_MESSAGE.to_string(),
    }
}

#[tauri::command]
pub fn get_update_state() -> Option<serde_json::Value> {
    None
}

#[tauri::command]
pub fn install_pending_update() -> Result<(), String> {
    Err(UPDATE_INSTALL_MESSAGE.to_string())
}

#[tauri::command]
pub fn dismiss_update() -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub fn ignore_current_update_version() -> Result<(), String> {
    Ok(())
}

pub fn schedule_startup_check(_app: &AppHandle) {}

pub fn is_busy(_app: &AppHandle) -> bool {
    false
}

pub fn on_update_window_destroyed(_app: &AppHandle) {}
