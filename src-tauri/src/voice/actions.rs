//! OS side effects for voice commands: SAPI speech, shell, media keys,
//! power control and Open-Meteo weather.

use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Mutex, OnceLock,
    },
    time::Duration,
};

use serde_json::Value;
use tauri::{AppHandle, Manager};

use super::{
    now_ms,
    parser::{AppTarget, MediaAction, PowerAction, VolumeAction},
    VoiceManager, VoiceWeather,
};

// ---------------------------------------------------------------------------
// Text to speech (Windows SAPI)
// ---------------------------------------------------------------------------

static TTS_TX: OnceLock<Mutex<mpsc::Sender<String>>> = OnceLock::new();
static TTS_STOP: AtomicBool = AtomicBool::new(false);
static SPEAKING: AtomicBool = AtomicBool::new(false);
static LAST_SPEECH_MS: AtomicU64 = AtomicU64::new(0);

/// True while the assistant is speaking and shortly after, so the microphone
/// does not recognize the assistant's own voice.
pub fn speech_active() -> bool {
    SPEAKING.load(Ordering::Relaxed)
        || now_ms().saturating_sub(LAST_SPEECH_MS.load(Ordering::Relaxed)) < 1_200
}

pub fn init_tts() {
    let (tx, rx) = mpsc::channel::<String>();
    if TTS_TX.set(Mutex::new(tx)).is_err() {
        return;
    }
    std::thread::spawn(move || tts_loop(rx));
}

pub fn stop_tts() {
    TTS_STOP.store(true, Ordering::Relaxed);
}

pub fn speak(app: &AppHandle, text: &str) {
    if text.trim().is_empty() {
        return;
    }
    let enabled = {
        let mgr = app.state::<VoiceManager>();
        let file = mgr.lock();
        file.saved.settings.tts
    };
    if !enabled {
        return;
    }
    if let Some(tx) = TTS_TX.get() {
        if let Ok(tx) = tx.lock() {
            let _ = tx.send(text.to_string());
        }
    }
}

fn tts_loop(rx: mpsc::Receiver<String>) {
    #[cfg(windows)]
    {
        use windows::Win32::System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
        };
        let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        let voice = unsafe { create_voice() };
        if voice.is_none() {
            eprintln!("voice: SAPI voice is unavailable, replies will be silent");
        } else if let Some(voice) = &voice {
            unsafe {
                if let Ok(token) = voice.GetVoice() {
                    if let Ok(id) = token.GetId() {
                        eprintln!("voice: TTS token {}", id.to_string().unwrap_or_default());
                    }
                }
            }
        }
        while let Ok(text) = rx.recv() {
            if TTS_STOP.load(Ordering::Relaxed) {
                break;
            }
            if let Some(voice) = &voice {
                let wide = to_wide(&text);
                SPEAKING.store(true, Ordering::Relaxed);
                let result = unsafe {
                    voice.Speak(
                        windows::core::PCWSTR::from_raw(wide.as_ptr()),
                        0,
                        None,
                    )
                };
                if let Err(error) = result {
                    eprintln!("voice: SAPI failed: {error}");
                }
                SPEAKING.store(false, Ordering::Relaxed);
                LAST_SPEECH_MS.store(now_ms(), Ordering::Relaxed);
            }
        }
        unsafe { CoUninitialize() };
    }
    #[cfg(not(windows))]
    {
        let _ = rx;
    }
}

#[cfg(windows)]
unsafe fn create_voice() -> Option<windows::Win32::Media::Speech::ISpVoice> {
    use windows::{
        core::{GUID, PCWSTR},
        Win32::{
            Media::Speech::{ISpObjectToken, ISpVoice},
            System::Com::{CoCreateInstance, CLSCTX_ALL},
        },
    };

    const CLSID_SP_VOICE: GUID = GUID::from_u128(0x96749377_3391_11d2_9ee3_00c04f797396);
    const CLSID_SP_OBJECT_TOKEN: GUID = GUID::from_u128(0xef411752_3736_4cb4_9c8c_8e6619afb1a5);

    let voice: ISpVoice = CoCreateInstance(&CLSID_SP_VOICE, None, CLSCTX_ALL).ok()?;
    // The machine default voice may be English, so prefer the Russian SAPI voice.
    if let Ok(token) = CoCreateInstance::<_, ISpObjectToken>(&CLSID_SP_OBJECT_TOKEN, None, CLSCTX_ALL)
    {
        let id = to_wide(
            "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech\\Voices\\Tokens\\TTS_MS_RU-RU_IRINA_11.0",
        );
        if token
            .SetId(PCWSTR::null(), PCWSTR::from_raw(id.as_ptr()), false)
            .is_ok()
        {
            let _ = voice.SetVoice(&token);
        }
    }
    Some(voice)
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

pub fn open_url(target: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::{
            core::PCWSTR,
            Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        };
        let operation = to_wide("open");
        let file = to_wide(target);
        let result = unsafe {
            ShellExecuteW(
                None,
                PCWSTR::from_raw(operation.as_ptr()),
                PCWSTR::from_raw(file.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        let code = result.0 as isize;
        if code > 32 {
            Ok(())
        } else {
            Err(format!("код ошибки {code}"))
        }
    }
    #[cfg(not(windows))]
    {
        let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        std::process::Command::new(opener)
            .arg(target)
            .spawn()
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
}

pub fn open_app(target: AppTarget) -> Result<String, String> {
    let (program, reply) = match target {
        AppTarget::Explorer => ("explorer.exe", "Открываю проводник."),
        AppTarget::Notepad => ("notepad.exe", "Открываю блокнот."),
        AppTarget::Calculator => ("calc.exe", "Открываю калькулятор."),
        AppTarget::Settings | AppTarget::Widgets => return Ok(String::new()),
    };
    #[cfg(windows)]
    let spawned = std::process::Command::new(program).spawn();
    #[cfg(not(windows))]
    let spawned = std::process::Command::new(program).spawn();
    spawned.map_err(|error| error.to_string())?;
    Ok(reply.to_string())
}

// ---------------------------------------------------------------------------
// Media, volume and lock screen
// ---------------------------------------------------------------------------

pub fn volume(action: VolumeAction) {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP,
        };
        let key = match action {
            VolumeAction::Up => VK_VOLUME_UP,
            VolumeAction::Down => VK_VOLUME_DOWN,
            VolumeAction::Mute => VK_VOLUME_MUTE,
        };
        send_media_key(key);
    }
}

pub fn media(action: MediaAction) {
    #[cfg(windows)]
    {
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK,
        };
        let key = match action {
            MediaAction::PlayPause => VK_MEDIA_PLAY_PAUSE,
            MediaAction::Next => VK_MEDIA_NEXT_TRACK,
            MediaAction::Previous => VK_MEDIA_PREV_TRACK,
        };
        send_media_key(key);
    }
}

#[cfg(windows)]
fn send_media_key(key: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
    };

    fn event(key: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: key,
                    wScan: 0,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    let inputs = [event(key, KEYBD_EVENT_FLAGS(0)), event(key, KEYEVENTF_KEYUP)];
    unsafe {
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

pub fn lock_screen() -> Result<(), String> {
    #[cfg(windows)]
    {
        unsafe { windows::Win32::System::Shutdown::LockWorkStation() }
            .map_err(|error| error.message().to_string())
    }
    #[cfg(not(windows))]
    {
        Err("блокировка экрана поддерживается только в Windows".into())
    }
}

// ---------------------------------------------------------------------------
// Power
// ---------------------------------------------------------------------------

pub fn schedule_power(action: PowerAction, seconds: u64) -> Result<(), String> {
    let flag = match action {
        PowerAction::Shutdown => "/s",
        PowerAction::Restart => "/r",
    };
    let mut command = std::process::Command::new(if cfg!(windows) { "shutdown" } else { "shutdown" });
    if cfg!(windows) {
        command.args([flag, "/t", &seconds.to_string()]);
    } else {
        command.args(["-h", "now"]);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let status = command.status().map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("код {}", status.code().unwrap_or(-1)))
    }
}

pub fn cancel_power() -> Result<(), String> {
    let mut command = std::process::Command::new("shutdown");
    if cfg!(windows) {
        command.arg("/a");
    } else {
        command.args(["-c"]);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let status = command.status().map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("выключение не было запланировано".into())
    }
}

// ---------------------------------------------------------------------------
// Weather (Open-Meteo, no API key)
// ---------------------------------------------------------------------------

pub fn fetch_weather(city: Option<&str>) -> Result<VoiceWeather, String> {
    let query = city.map(str::trim).filter(|city| !city.is_empty());
    let (name, country, latitude, longitude) = match query {
        Some(city) => geocode(city)?,
        None => ("Москва".to_string(), "Россия".to_string(), 55.7558, 37.6173),
    };
    let url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={latitude}&longitude={longitude}\
         &current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m\
         &timezone=auto"
    );
    let json = get_json(&url)?;
    let current = json
        .get("current")
        .ok_or("сервис погоды не вернул данные")?;
    let code = current["weather_code"].as_u64().unwrap_or(3) as u32;
    let (description, icon) = weather_code_info(code);
    Ok(VoiceWeather {
        city: name,
        country,
        temperature: current["temperature_2m"].as_f64().unwrap_or_default(),
        apparent: current["apparent_temperature"].as_f64().unwrap_or_default(),
        humidity: current["relative_humidity_2m"].as_f64().unwrap_or_default(),
        wind: current["wind_speed_10m"].as_f64().unwrap_or_default(),
        precipitation: current["precipitation"].as_f64().unwrap_or_default(),
        code,
        description: description.to_string(),
        icon: icon.to_string(),
        fetched_at: now_ms(),
    })
}

fn geocode(city: &str) -> Result<(String, String, f64, f64), String> {
    let mut best: Option<(f64, String, String, f64, f64)> = None;
    for candidate in city_variants(city) {
        let url = format!(
            "https://geocoding-api.open-meteo.com/v1/search?name={}&count=5&language=ru&format=json",
            percent_encode(&candidate)
        );
        let Ok(json) = get_json(&url) else { continue };
        let Some(results) = json.get("results").and_then(|results| results.as_array()) else {
            continue;
        };
        for place in results {
            let population = place["population"].as_f64().unwrap_or(0.0);
            if best
                .as_ref()
                .map(|(best_population, ..)| population > *best_population)
                .unwrap_or(true)
            {
                best = Some((
                    population,
                    place["name"].as_str().unwrap_or(city).to_string(),
                    place["country"].as_str().unwrap_or("").to_string(),
                    place["latitude"].as_f64().unwrap_or(55.7558),
                    place["longitude"].as_f64().unwrap_or(37.6173),
                ));
            }
        }
        if best
            .as_ref()
            .map(|(population, ..)| *population > 100_000.0)
            .unwrap_or(false)
        {
            break;
        }
    }
    best.map(|(_, name, country, latitude, longitude)| (name, country, latitude, longitude))
        .ok_or_else(|| format!("город «{city}» не найден"))
}

/// "Москве" -> ["Москве", "москв"] so Open-Meteo can find Москва.
fn city_variants(city: &str) -> Vec<String> {
    let trimmed = city.trim();
    let mut variants = vec![trimmed.to_string()];
    let lower = trimmed.to_lowercase();
    for suffix in [
        "ами", "ями", "ого", "его", "ому", "ему", "ой", "ей", "ах", "ях", "ом", "ем", "е", "и",
        "у", "ю", "ы", "а", "я",
    ] {
        if lower.ends_with(suffix) && lower.len() > suffix.len() + 4 {
            variants.push(lower[..lower.len() - suffix.len()].to_string());
            break;
        }
    }
    variants
}

fn get_json(url: &str) -> Result<Value, String> {    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(10)))
        .build();
    let agent = ureq::Agent::new_with_config(config);
    let mut response = agent
        .get(url)
        .call()
        .map_err(|error| error.to_string())?;
    let body: String = response
        .body_mut()
        .read_to_string()
        .map_err(|error| error.to_string())?;
    serde_json::from_str(&body).map_err(|error| error.to_string())
}

fn percent_encode(text: &str) -> String {
    let mut out = String::new();
    for byte in text.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// WMO weather interpretation codes, same labels as the dashboard.
pub fn weather_code_info(code: u32) -> (&'static str, &'static str) {
    match code {
        0 => ("Ясно", "☀️"),
        1 => ("Преимущественно ясно", "🌤️"),
        2 => ("Переменная облачность", "⛅"),
        3 => ("Пасмурно", "☁️"),
        45 | 48 => ("Туман", "🌫️"),
        51..=57 => ("Морось", "🌦️"),
        61..=67 => ("Дождь", "🌧️"),
        71..=77 => ("Снег", "❄️"),
        80..=82 => ("Ливень", "🌦️"),
        85 | 86 => ("Снегопад", "🌨️"),
        95 => ("Гроза", "⛈️"),
        96 | 99 => ("Гроза с градом", "⛈️"),
        _ => ("Облачно", "☁️"),
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn to_wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weather_codes_have_labels() {
        assert_eq!(weather_code_info(0).0, "Ясно");
        assert_eq!(weather_code_info(3).0, "Пасмурно");
        assert_eq!(weather_code_info(95).0, "Гроза");
    }

    #[test]
    fn encodes_url_query() {
        assert_eq!(percent_encode("Москва"), "%D0%9C%D0%BE%D1%81%D0%BA%D0%B2%D0%B0");
        assert_eq!(percent_encode("new york"), "new%20york");
    }

    #[test]
    fn strips_russian_case_endings_for_geocoding() {
        assert_eq!(city_variants("Москве"), vec!["Москве".to_string(), "москв".to_string()]);
        assert_eq!(city_variants("Казани"), vec!["Казани".to_string(), "казан".to_string()]);
        assert_eq!(city_variants("Питер"), vec!["Питер".to_string()]);
    }
}
