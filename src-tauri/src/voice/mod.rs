//! Voice control and desktop widgets for Mengji × YIERBUBU.
//!
//! Speech is recognized locally with Vosk, commands are parsed in `parser`,
//! OS actions (SAPI speech, media keys, power) live in `actions`, and the
//! microphone/recognizer thread lives in `asr`.

mod actions;
mod asr;
pub mod parser;

use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use chrono::{Datelike, Local, Timelike};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use parser::{MediaAction, PowerAction, VoiceCommand, VolumeAction};

const MAX_HISTORY: usize = 60;
const ARM_WINDOW_MS: u64 = 8_000;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Persisted data
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VoiceSettings {
    pub enabled: bool,
    pub tts: bool,
    pub wake_words: Vec<String>,
    pub input_device: Option<String>,
    pub widgets_on_start: bool,
}

impl Default for VoiceSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            tts: true,
            wake_words: parser::DEFAULT_WAKE_WORDS
                .iter()
                .map(|word| word.to_string())
                .collect(),
            input_device: None,
            widgets_on_start: false,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTimer {
    id: u64,
    label: String,
    minutes: u32,
    ends_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingPower {
    action: String,
    minutes: u32,
    stage: String,
    due_at: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    at: u64,
    heard: String,
    reply: String,
    command: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceWeather {
    city: String,
    country: String,
    temperature: f64,
    apparent: f64,
    humidity: f64,
    wind: f64,
    precipitation: f64,
    code: u32,
    description: String,
    icon: String,
    fetched_at: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct SavedVoice {
    settings: VoiceSettings,
    history: Vec<HistoryEntry>,
    timers: Vec<VoiceTimer>,
    pending_power: Option<PendingPower>,
    weather: Option<VoiceWeather>,
    counter: u64,
}

struct VoiceFile {
    path: PathBuf,
    saved: SavedVoice,
}

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    pub mic_ready: bool,
    pub armed: bool,
    pub partial: String,
    pub last_heard: String,
    pub last_reply: String,
    pub error: Option<String>,
}

pub struct VoiceManager {
    file: Mutex<VoiceFile>,
    status: Mutex<VoiceStatus>,
    asr: Mutex<Option<asr::AsrHandle>>,
    armed_until: Mutex<u64>,
    ticker_stop: Arc<AtomicBool>,
}

impl VoiceManager {
    fn lock(&self) -> MutexGuard<'_, VoiceFile> {
        self.file
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn status(&self) -> MutexGuard<'_, VoiceStatus> {
        self.status
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn save_locked(file: &VoiceFile) -> Result<(), String> {
    if let Some(directory) = file.path.parent() {
        fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    }
    let temp = file
        .path
        .with_extension(format!("{}.tmp", std::process::id()));
    let bytes = serde_json::to_vec_pretty(&file.saved).map_err(|error| error.to_string())?;
    fs::write(&temp, bytes).map_err(|error| error.to_string())?;
    fs::rename(&temp, &file.path).map_err(|error| error.to_string())
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTimerDto {
    id: u64,
    label: String,
    minutes: u32,
    ends_at: u64,
    remaining_seconds: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingPowerDto {
    action: String,
    minutes: u32,
    stage: String,
    due_at: Option<u64>,
    remaining_seconds: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStateDto {
    app_version: String,
    settings: VoiceSettings,
    status: VoiceStatus,
    timers: Vec<VoiceTimerDto>,
    pending_power: Option<PendingPowerDto>,
    history: Vec<HistoryEntry>,
    weather: Option<VoiceWeather>,
}

pub fn snapshot(app: &AppHandle) -> VoiceStateDto {
    let mgr = app.state::<VoiceManager>();
    let file = mgr.lock();
    let status = mgr.status().clone();
    let now = now_ms();
    let timers = file
        .saved
        .timers
        .iter()
        .map(|timer| VoiceTimerDto {
            id: timer.id,
            label: timer.label.clone(),
            minutes: timer.minutes,
            ends_at: timer.ends_at,
            remaining_seconds: timer.ends_at.saturating_sub(now) / 1000,
        })
        .collect();
    let pending_power = file.saved.pending_power.as_ref().map(|pending| PendingPowerDto {
        action: pending.action.clone(),
        minutes: pending.minutes,
        stage: pending.stage.clone(),
        due_at: pending.due_at,
        remaining_seconds: pending
            .due_at
            .map(|due| due.saturating_sub(now) / 1000),
    });
    VoiceStateDto {
        app_version: app.package_info().version.to_string(),
        settings: file.saved.settings.clone(),
        status,
        timers,
        pending_power,
        history: file.saved.history.clone(),
        weather: file.saved.weather.clone(),
    }
}

fn emit_state(app: &AppHandle) {
    let dto = snapshot(app);
    let _ = app.emit("voice-state-updated", &dto);
}

fn set_status(app: &AppHandle, update: impl FnOnce(&mut VoiceStatus)) {
    {
        let mgr = app.state::<VoiceManager>();
        let mut status = mgr.status();
        update(&mut status);
    }
    emit_state(app);
}

// ---------------------------------------------------------------------------
// Setup and lifecycle
// ---------------------------------------------------------------------------

pub fn init(app: &AppHandle) {
    let base = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let path = base.join("voice.json");
    let mut saved = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice::<SavedVoice>(&bytes).unwrap_or_else(|error| {
            eprintln!("failed to read voice state: {error}");
            SavedVoice::default()
        }),
        Err(_) => SavedVoice::default(),
    };
    if saved.settings.wake_words.is_empty() {
        saved.settings.wake_words = VoiceSettings::default().wake_words;
    }
    if let Some(pending) = &saved.pending_power {
        if pending.stage == "scheduled" && pending.due_at.unwrap_or(0) <= now_ms() {
            saved.pending_power = None;
        }
    }
    let manager = VoiceManager {
        file: Mutex::new(VoiceFile { path, saved }),
        status: Mutex::new(VoiceStatus::default()),
        asr: Mutex::new(None),
        armed_until: Mutex::new(0),
        ticker_stop: Arc::new(AtomicBool::new(false)),
    };
    let enabled = manager.lock().saved.settings.enabled;
    let widgets_on_start = manager.lock().saved.settings.widgets_on_start;
    app.manage(manager);

    actions::init_tts();
    start_ticker(app.clone());
    if enabled {
        start_asr(app);
    }
    if widgets_on_start {
        let _ = show_voice_widgets(app);
    }
}

pub fn shutdown(app: &AppHandle) {
    if let Some(mgr) = app.try_state::<VoiceManager>() {
        mgr.ticker_stop.store(true, Ordering::Relaxed);
        stop_asr_locked(&mgr);
    }
    actions::stop_tts();
}

fn start_ticker(app: AppHandle) {
    let stop = app
        .state::<VoiceManager>()
        .ticker_stop
        .clone();
    std::thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(500));
            tick(&app);
        }
    });
}

fn tick(app: &AppHandle) {
    let now = now_ms();
    let (finished, cleared_power) = {
        let mgr = app.state::<VoiceManager>();
        let mut file = mgr.lock();
        let before = file.saved.timers.len() + usize::from(file.saved.pending_power.is_some());
        let finished: Vec<VoiceTimer> = file
            .saved
            .timers
            .iter()
            .filter(|timer| timer.ends_at <= now)
            .cloned()
            .collect();
        file.saved.timers.retain(|timer| timer.ends_at > now);
        let mut cleared_power = false;
        if let Some(pending) = &file.saved.pending_power {
            if pending.stage == "scheduled" && pending.due_at.unwrap_or(0) <= now {
                file.saved.pending_power = None;
                cleared_power = true;
            }
        }
        let after = file.saved.timers.len() + usize::from(file.saved.pending_power.is_some());
        if before != after {
            if let Err(error) = save_locked(&file) {
                eprintln!("failed to save voice state: {error}");
            }
        }
        (finished, cleared_power)
    };
    if finished.is_empty() && !cleared_power {
        return;
    }
    for timer in finished {
        let reply = format!("Таймер на {} завершён.", duration_text(timer.minutes));
        set_status(app, |status| status.last_reply = reply.clone());
        actions::speak(app, &reply);
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.emit("pet-interact", "cheekRub");
        }
    }
    emit_state(app);
}

// ---------------------------------------------------------------------------
// Listening state
// ---------------------------------------------------------------------------

fn arm(app: &AppHandle, window_ms: u64) {
    {
        let mgr = app.state::<VoiceManager>();
        *mgr.armed_until.lock().unwrap_or_else(|p| p.into_inner()) = now_ms() + window_ms;
        let mut status = mgr.status();
        status.armed = true;
    }
    emit_state(app);
}

fn is_armed(app: &AppHandle) -> bool {
    let mgr = app.state::<VoiceManager>();
    let until = *mgr.armed_until.lock().unwrap_or_else(|p| p.into_inner());
    until > now_ms()
}

fn disarm(app: &AppHandle) {
    let mgr = app.state::<VoiceManager>();
    *mgr.armed_until.lock().unwrap_or_else(|p| p.into_inner()) = 0;
    mgr.status().armed = false;
}

pub fn arm_from_hotkey(app: &AppHandle) {
    set_status(app, |status| {
        status.partial = "Говорите...".into();
        status.error = None;
    });
    arm(app, ARM_WINDOW_MS);
}

fn pending_power_stage(app: &AppHandle) -> Option<String> {
    let mgr = app.state::<VoiceManager>();
    let file = mgr.lock();
    file.saved
        .pending_power
        .as_ref()
        .map(|pending| pending.stage.clone())
}

// ---------------------------------------------------------------------------
// Speech results from the recognizer thread
// ---------------------------------------------------------------------------

pub fn on_partial(app: &AppHandle, text: &str) {
    let normalized = parser::normalize(text);
    if normalized.is_empty() || normalized.contains("[unk]") {
        return;
    }
    let wake_words = {
        let mgr = app.state::<VoiceManager>();
        let file = mgr.lock();
        file.saved.settings.wake_words.clone()
    };
    if parser::contains_wake_word(&normalized, &wake_words) && !is_armed(app) {
        arm(app, ARM_WINDOW_MS);
    }
    let changed = {
        let mgr = app.state::<VoiceManager>();
        let mut status = mgr.status();
        if status.partial == normalized {
            false
        } else {
            status.partial = normalized;
            true
        }
    };
    if changed {
        emit_state(app);
    }
}

pub fn on_final(app: &AppHandle, text: &str) {
    let normalized = parser::normalize(text);
    if normalized.is_empty() || normalized.contains("[unk]") {
        return;
    }
    set_status(app, |status| {
        status.last_heard = normalized.clone();
        status.partial.clear();
    });

    // A pending power confirmation accepts a plain "да" / "отмена".
    if pending_power_stage(app).as_deref() == Some("confirm") {
        handle_text(app, &normalized);
        return;
    }

    let wake_words = {
        let mgr = app.state::<VoiceManager>();
        let file = mgr.lock();
        file.saved.settings.wake_words.clone()
    };

    if is_armed(app) {
        disarm(app);
        let command = parser::strip_wake_word(&normalized, &wake_words).unwrap_or(normalized);
        if !command.is_empty() {
            handle_text(app, &command);
        }
        return;
    }

    if parser::contains_wake_word(&normalized, &wake_words) {
        match parser::strip_wake_word(&normalized, &wake_words) {
            Some(rest) if !rest.is_empty() => {
                handle_text(app, &rest);
            }
            _ => arm(app, ARM_WINDOW_MS),
        }
    }
}

// ---------------------------------------------------------------------------
// Command execution
// ---------------------------------------------------------------------------

pub fn handle_text(app: &AppHandle, text: &str) -> String {
    let normalized = parser::normalize(text);
    if normalized.is_empty() {
        return String::new();
    }

    let reply = if pending_power_stage(app).as_deref() == Some("confirm") {
        if is_yes(&normalized) {
            confirm_power(app)
        } else if is_no(&normalized) {
            cancel_power(app)
        } else {
            // The user moved on to another command; drop the unanswered question.
            take_pending_power(app);
            let command = parser::parse_command(&normalized);
            execute(app, command)
        }
    } else {
        let command = parser::parse_command(&normalized);
        execute(app, command)
    };

    set_status(app, |status| {
        status.last_heard = normalized.clone();
        status.last_reply = reply.clone();
    });
    record_history(app, &normalized, &reply);
    actions::speak(app, &reply);
    emit_state(app);
    reply
}

fn is_yes(text: &str) -> bool {
    matches!(text, "да" | "ага" | "конечно" | "подтверждаю" | "выключай" | "перезагружай")
        || text.starts_with("да ")
        || text.contains("подтверждаю")
}

fn is_no(text: &str) -> bool {
    matches!(text, "нет" | "отмена" | "не надо" | "стоп" | "не выключай")
        || text.starts_with("нет ")
        || text.contains("отмена")
}

fn record_history(app: &AppHandle, heard: &str, reply: &str) {
    let mgr = app.state::<VoiceManager>();
    let mut file = mgr.lock();
    file.saved.history.insert(
        0,
        HistoryEntry {
            at: now_ms(),
            heard: heard.to_string(),
            reply: reply.to_string(),
            command: String::new(),
        },
    );
    file.saved.history.truncate(MAX_HISTORY);
    if let Err(error) = save_locked(&file) {
        eprintln!("failed to save voice state: {error}");
    }
}

fn update_saved(app: &AppHandle, update: impl FnOnce(&mut SavedVoice)) {
    {
        let mgr = app.state::<VoiceManager>();
        let mut file = mgr.lock();
        update(&mut file.saved);
        if let Err(error) = save_locked(&file) {
            eprintln!("failed to save voice state: {error}");
        }
    }
    emit_state(app);
}

fn execute(app: &AppHandle, command: VoiceCommand) -> String {
    match command {
        VoiceCommand::Time => {
            let now = Local::now();
            format!("Сейчас {:02}:{:02}.", now.hour(), now.minute())
        }
        VoiceCommand::Date => {
            let now = Local::now();
            format!(
                "Сегодня {} {} {} года.",
                now.day(),
                month_name(now.month()),
                now.year()
            )
        }
        VoiceCommand::Weekday => {
            let now = Local::now();
            format!("Сегодня {}.", weekday_name(now.weekday().num_days_from_monday()))
        }
        VoiceCommand::Weather { city } => {
            let city = city.or_else(|| {
                let mgr = app.state::<VoiceManager>();
                let file = mgr.lock();
                file.saved.weather.as_ref().map(|weather| weather.city.clone())
            });
            match actions::fetch_weather(city.as_deref()) {
                Ok(weather) => {
                    let reply = weather_reply(&weather);
                    update_saved(app, |saved| saved.weather = Some(weather));
                    reply
                }
                Err(error) => format!("Не удалось узнать погоду: {error}"),
            }
        }
        VoiceCommand::StartTimer { minutes, label } => {
            let mut number = 0;
            update_saved(app, |saved| {
                saved.counter = saved.counter.saturating_add(1);
                number = saved.counter;
                saved.timers.push(VoiceTimer {
                    id: saved.counter,
                    label: label.unwrap_or_else(|| format!("Таймер {number}")),
                    minutes,
                    ends_at: now_ms() + u64::from(minutes) * 60_000,
                });
            });
            format!("Таймер на {} поставлен.", duration_text(minutes))
        }
        VoiceCommand::CancelTimer { all } => {
            let mut cancelled = 0;
            update_saved(app, |saved| {
                if all {
                    cancelled = saved.timers.len();
                    saved.timers.clear();
                } else if let Some(index) = saved
                    .timers
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, timer)| timer.ends_at)
                    .map(|(index, _)| index)
                {
                    saved.timers.remove(index);
                    cancelled = 1;
                }
            });
            if cancelled == 0 {
                "Активных таймеров нет.".to_string()
            } else if all {
                "Все таймеры отменены.".to_string()
            } else {
                "Таймер отменён.".to_string()
            }
        }
        VoiceCommand::ListTimers => {
            let mgr = app.state::<VoiceManager>();
            let file = mgr.lock();
            if file.saved.timers.is_empty() {
                "Активных таймеров нет.".to_string()
            } else {
                let now = now_ms();
                let mut timers = file.saved.timers.clone();
                timers.sort_by_key(|timer| timer.ends_at);
                let list = timers
                    .iter()
                    .map(|timer| {
                        let seconds = timer.ends_at.saturating_sub(now) / 1000;
                        format!("{}: осталось {}", timer.label, clock_text(seconds))
                    })
                    .collect::<Vec<_>>()
                    .join("; ");
                format!("{list}.")
            }
        }
        VoiceCommand::Power { action, minutes } => {
            let action_text = power_action_text(action);
            update_saved(app, |saved| {
                saved.pending_power = Some(PendingPower {
                    action: match action {
                        PowerAction::Shutdown => "shutdown".into(),
                        PowerAction::Restart => "restart".into(),
                    },
                    minutes,
                    stage: "confirm".into(),
                    due_at: None,
                });
            });
            if minutes == 0 {
                format!("{action_text} компьютер сейчас? Скажите «да» или «отмена».")
            } else {
                format!(
                    "{action_text} компьютер через {}? Скажите «да» или «отмена».",
                    duration_text(minutes)
                )
            }
        }
        VoiceCommand::CancelPower => cancel_power(app),
        VoiceCommand::OpenBrowser => {
            match actions::open_url("https://ya.ru") {
                Ok(()) => "Открываю браузер.".to_string(),
                Err(error) => format!("Не удалось открыть браузер: {error}"),
            }
        }
        VoiceCommand::OpenSite { url, name } => match actions::open_url(&url) {
            Ok(()) => format!("Открываю {name}."),
            Err(error) => format!("Не удалось открыть {name}: {error}"),
        },
        VoiceCommand::OpenApp { app: target } => {
            if target == parser::AppTarget::Settings {
                match crate::desktop::show_settings(app) {
                    Ok(()) => "Открываю панель.".to_string(),
                    Err(error) => format!("Не удалось открыть панель: {error}"),
                }
            } else if target == parser::AppTarget::Widgets {
                match show_voice_widgets(app) {
                    Ok(()) => "Открываю виджеты.".to_string(),
                    Err(error) => format!("Не удалось открыть виджеты: {error}"),
                }
            } else {
                match actions::open_app(target) {
                    Ok(reply) => reply,
                    Err(error) => format!("Не удалось запустить приложение: {error}"),
                }
            }
        }
        VoiceCommand::Volume { action } => {
            actions::volume(action);
            match action {
                VolumeAction::Up => "Сделал громче.".to_string(),
                VolumeAction::Down => "Сделал тише.".to_string(),
                VolumeAction::Mute => "Переключил звук.".to_string(),
            }
        }
        VoiceCommand::Media { action } => {
            actions::media(action);
            match action {
                MediaAction::PlayPause => "Переключил воспроизведение.".to_string(),
                MediaAction::Next => "Следующий трек.".to_string(),
                MediaAction::Previous => "Предыдущий трек.".to_string(),
            }
        }
        VoiceCommand::LockScreen => match actions::lock_screen() {
            Ok(()) => "Блокирую экран.".to_string(),
            Err(error) => format!("Не удалось заблокировать экран: {error}"),
        },
        VoiceCommand::Help => help_text(),
        VoiceCommand::Unknown => {
            "Не понял команду. Скажите «помощь», чтобы услышать список команд.".to_string()
        }
    }
}

fn confirm_power(app: &AppHandle) -> String {
    let pending = {
        let mgr = app.state::<VoiceManager>();
        let file = mgr.lock();
        file.saved.pending_power.clone()
    };
    let Some(pending) = pending else {
        return "Нет запланированного выключения.".to_string();
    };
    let action = if pending.action == "restart" {
        PowerAction::Restart
    } else {
        PowerAction::Shutdown
    };
    let seconds = (u64::from(pending.minutes) * 60).max(30);
    match actions::schedule_power(action, seconds) {
        Ok(()) => eprintln!("voice: power action scheduled in {seconds} s"),
        Err(error) => return format!("Не удалось запланировать: {error}"),
    }
    update_saved(app, |saved| {
        if let Some(pending) = &mut saved.pending_power {
            pending.stage = "scheduled".into();
            pending.due_at = Some(now_ms() + seconds * 1000);
        }
    });
    format!(
        "Хорошо, компьютер {} через {}. Скажите «отмени выключение», если передумали.",
        if action == PowerAction::Restart {
            "перезагрузится"
        } else {
            "выключится"
        },
        clock_text(seconds)
    )
}

fn take_pending_power(app: &AppHandle) -> Option<PendingPower> {
    let mgr = app.state::<VoiceManager>();
    let mut file = mgr.lock();
    let pending = file.saved.pending_power.take();
    if pending.is_some() {
        if let Err(error) = save_locked(&file) {
            eprintln!("failed to save voice state: {error}");
        }
    }
    pending
}

fn cancel_power(app: &AppHandle) -> String {
    let Some(pending) = take_pending_power(app) else {
        return "Выключение не запланировано.".to_string();
    };
    if pending.stage == "scheduled" {
        match actions::cancel_power() {
            Ok(()) => eprintln!("voice: scheduled power action cancelled"),
            Err(error) => eprintln!("voice: failed to cancel scheduled power action: {error}"),
        }
    }
    emit_state(app);
    "Отменил выключение.".to_string()
}

fn help_text() -> String {
    "Я умею: подсказать время, дату и день недели, рассказать погоду, поставить и отменить таймер, выключить или перезагрузить компьютер по таймеру, открыть браузер, сайты и приложения, изменить громкость, управлять музыкой и заблокировать экран. Скажите, например: «Бубу, поставь таймер на 15 минут».".to_string()
}

fn power_action_text(action: PowerAction) -> &'static str {
    match action {
        PowerAction::Shutdown => "Выключить",
        PowerAction::Restart => "Перезагрузить",
    }
}

fn weather_reply(weather: &VoiceWeather) -> String {
    let temperature = rounded_temperature(weather.temperature);
    let city = if weather.city.trim().is_empty() {
        "выбранном городе".to_string()
    } else {
        format!("городе {}", weather.city.trim())
    };
    format!(
        "Погода в {city}: {temperature}, {}. Влажность {} процентов, ветер {} километров в час.",
        weather.description.to_lowercase(),
        weather.humidity.round(),
        weather.wind.round()
    )
}

fn rounded_temperature(value: f64) -> String {
    let rounded = value.round() as i64;
    let degrees = plural_ru(rounded.abs(), "градус", "градуса", "градусов");
    if rounded > 0 {
        format!("плюс {rounded} {degrees}")
    } else if rounded == 0 {
        "ноль градусов".to_string()
    } else {
        format!("минус {} {degrees}", rounded.abs())
    }
}

fn month_name(month: u32) -> &'static str {
    match month {
        1 => "января",
        2 => "февраля",
        3 => "марта",
        4 => "апреля",
        5 => "мая",
        6 => "июня",
        7 => "июля",
        8 => "августа",
        9 => "сентября",
        10 => "октября",
        11 => "ноября",
        _ => "декабря",
    }
}

fn weekday_name(index: u32) -> &'static str {
    match index {
        0 => "понедельник",
        1 => "вторник",
        2 => "среда",
        3 => "четверг",
        4 => "пятница",
        5 => "суббота",
        _ => "воскресенье",
    }
}

fn duration_text(minutes: u32) -> String {
    let minutes = minutes as i64;
    let (count, word) = if minutes % 60 == 0 && minutes >= 60 {
        (minutes / 60, plural_ru(minutes / 60, "час", "часа", "часов"))
    } else {
        (minutes, plural_ru(minutes, "минуту", "минуты", "минут"))
    };
    format!("{count} {word}")
}

fn plural_ru(value: i64, one: &'static str, few: &'static str, many: &'static str) -> &'static str {
    let value = value.abs();
    if value % 100 >= 11 && value % 100 <= 14 {
        many
    } else if value % 10 == 1 {
        one
    } else if (2..=4).contains(&(value % 10)) {
        few
    } else {
        many
    }
}

fn clock_text(total_seconds: u64) -> String {
    let hours = total_seconds / 3600;
    let minutes = (total_seconds % 3600) / 60;
    let seconds = total_seconds % 60;
    if hours > 0 {
        format!("{hours} ч {minutes:02} мин")
    } else if minutes > 0 {
        format!("{minutes} мин {seconds:02} с")
    } else {
        format!("{seconds} с")
    }
}

// ---------------------------------------------------------------------------
// Recognizer lifecycle
// ---------------------------------------------------------------------------

pub fn start_asr(app: &AppHandle) {
    let mgr = app.state::<VoiceManager>();
    let mut slot = mgr.asr.lock().unwrap_or_else(|p| p.into_inner());
    if slot.is_some() {
        return;
    }
    *slot = Some(asr::spawn(app.clone()));
    drop(slot);
    set_status(app, |status| {
        status.error = None;
    });
}

pub fn stop_asr(app: &AppHandle) {
    let mgr = app.state::<VoiceManager>();
    stop_asr_locked(&mgr);
    set_status(app, |status| {
        status.mic_ready = false;
        status.armed = false;
        status.partial.clear();
    });
}

fn stop_asr_locked(mgr: &VoiceManager) {
    let mut slot = mgr.asr.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(mut handle) = slot.take() {
        handle.stop();
    }
}

pub fn restart_asr(app: &AppHandle) {
    stop_asr(app);
    start_asr(app);
}

// ---------------------------------------------------------------------------
// Window and device helpers
// ---------------------------------------------------------------------------

pub fn show_voice_widgets(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("voice-widgets") {
        window.unminimize()?;
        window.show()?;
        return Ok(());
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "voice-widgets")
        .expect("voice widgets window is configured")
        .clone();
    let window = tauri::WebviewWindowBuilder::from_config(app, &config)?.build()?;
    window.show()
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_voice_state(app: AppHandle) -> VoiceStateDto {
    snapshot(&app)
}

#[tauri::command]
pub async fn set_voice_settings(
    app: AppHandle,
    settings: VoiceSettings,
) -> Result<VoiceStateDto, String> {
    tauri::async_runtime::spawn_blocking(move || apply_settings(&app, settings))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn set_voice_listening(app: AppHandle, enabled: bool) -> Result<VoiceStateDto, String> {
    tauri::async_runtime::spawn_blocking(move || apply_listening(&app, enabled))
        .await
        .map_err(|error| error.to_string())
}

fn apply_settings(app: &AppHandle, settings: VoiceSettings) -> VoiceStateDto {
    let (was_enabled, old_device) = {
        let mgr = app.state::<VoiceManager>();
        let file = mgr.lock();
        (
            file.saved.settings.enabled,
            file.saved.settings.input_device.clone(),
        )
    };
    let mut settings = settings;
    settings.wake_words = settings
        .wake_words
        .iter()
        .map(|word| parser::normalize(word))
        .filter(|word| !word.is_empty())
        .collect();
    if settings.wake_words.is_empty() {
        settings.wake_words = VoiceSettings::default().wake_words;
    }
    update_saved(app, |saved| saved.settings = settings.clone());
    let device_changed = old_device != settings.input_device;
    if settings.enabled {
        if was_enabled && device_changed {
            restart_asr(app);
        } else if !was_enabled {
            start_asr(app);
        }
    } else if was_enabled {
        stop_asr(app);
    }
    snapshot(app)
}

fn apply_listening(app: &AppHandle, enabled: bool) -> VoiceStateDto {
    let settings = {
        let mgr = app.state::<VoiceManager>();
        let file = mgr.lock();
        file.saved.settings.clone()
    };
    apply_settings(app, VoiceSettings { enabled, ..settings })
}

#[tauri::command]
pub async fn run_voice_command(app: AppHandle, text: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || handle_text(&app, &text))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn cancel_voice_timer(app: AppHandle, id: Option<u64>) -> VoiceStateDto {
    update_saved(&app, |saved| {
        if let Some(id) = id {
            saved.timers.retain(|timer| timer.id != id);
        } else if let Some(index) = saved
            .timers
            .iter()
            .enumerate()
            .min_by_key(|(_, timer)| timer.ends_at)
            .map(|(index, _)| index)
        {
            saved.timers.remove(index);
        }
    });
    snapshot(&app)
}

#[tauri::command]
pub fn cancel_power_timer(app: AppHandle) -> VoiceStateDto {
    cancel_power(&app);
    snapshot(&app)
}

#[tauri::command]
pub fn clear_voice_history(app: AppHandle) -> VoiceStateDto {
    update_saved(&app, |saved| saved.history.clear());
    snapshot(&app)
}

#[tauri::command]
pub fn get_voice_devices() -> Vec<String> {
    asr::input_devices()
}

#[tauri::command]
pub async fn open_voice_widgets(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        show_voice_widgets(&app).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn hide_voice_widgets(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(window) = app.get_webview_window("voice-widgets") {
            window.hide().map_err(|error| error.to_string())?;
        }
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn open_voice_panel(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::desktop::show_settings(&app).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn voice_hotkey() -> String {
    "Ctrl+Alt+Space".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plural_forms() {
        assert_eq!(plural_ru(1, "час", "часа", "часов"), "час");
        assert_eq!(plural_ru(2, "час", "часа", "часов"), "часа");
        assert_eq!(plural_ru(5, "час", "часа", "часов"), "часов");
        assert_eq!(plural_ru(11, "час", "часа", "часов"), "часов");
        assert_eq!(plural_ru(21, "час", "часа", "часов"), "час");
    }

    #[test]
    fn duration_words() {
        assert_eq!(duration_text(1), "1 минуту");
        assert_eq!(duration_text(5), "5 минут");
        assert_eq!(duration_text(60), "1 час");
        assert_eq!(duration_text(120), "2 часа");
        assert_eq!(duration_text(180), "3 часа");
    }

    #[test]
    fn clock_output() {
        assert_eq!(clock_text(30), "30 с");
        assert_eq!(clock_text(90), "1 мин 30 с");
        assert_eq!(clock_text(3660), "1 ч 01 мин");
    }
}
