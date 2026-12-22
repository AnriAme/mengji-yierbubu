//! Microphone capture (cpal) and local speech recognition (Vosk via libloading).

use std::{
    ffi::{c_char, c_void},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use libloading::{Library, Symbol};
use tauri::{AppHandle, Manager};

use super::VoiceManager;

pub struct AsrHandle {
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
}

impl AsrHandle {
    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

pub fn spawn(app: AppHandle) -> AsrHandle {
    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = stop.clone();
    let join = thread::spawn(move || run(app, thread_stop));
    AsrHandle {
        stop,
        join: Some(join),
    }
}

pub fn input_devices() -> Vec<String> {
    let host = cpal::default_host();
    match host.input_devices() {
        Ok(devices) => devices
            .filter_map(|device| device.description().ok().map(|description| description.name().to_string()))
            .collect(),
        Err(_) => Vec::new(),
    }
}

fn report_error(app: &AppHandle, message: String) {
    eprintln!("voice: {message}");
    {
        let mgr = app.state::<VoiceManager>();
        let mut status = mgr.status();
        status.error = Some(message);
        status.mic_ready = false;
    }
    super::emit_state(app);
}

fn run(app: AppHandle, stop: Arc<AtomicBool>) {
    let Some(directory) = resource_dir(&app) else {
        report_error(
            &app,
            "Не найдены файлы распознавания речи (libvosk и русская модель).".into(),
        );
        return;
    };
    // Let Windows resolve libvosk.dll and its MinGW dependencies from the bundle.
    let mut entries = vec![directory.clone()];
    entries.extend(std::env::split_paths(
        &std::env::var_os("PATH").unwrap_or_default(),
    ));
    if let Ok(joined) = std::env::join_paths(entries) {
        std::env::set_var("PATH", joined);
    }

    let device_name = {
        let mgr = app.state::<VoiceManager>();
        let file = mgr.lock();
        file.saved.settings.input_device.clone()
    };
    let (stream, receiver) = match build_microphone(&device_name) {
        Ok(pair) => pair,
        Err(error) => {
            report_error(&app, error);
            return;
        }
    };
    let session = match VoskSession::open(&directory, receiver) {
        Ok(session) => session,
        Err(error) => {
            report_error(&app, error);
            return;
        }
    };
    if let Err(error) = stream.play() {
        report_error(&app, format!("Не удалось включить микрофон: {error}"));
        return;
    }
    {
        let mgr = app.state::<VoiceManager>();
        let mut status = mgr.status();
        status.mic_ready = true;
        status.error = None;
    }
    super::emit_state(&app);

    let mut last_partial = Instant::now() - Duration::from_secs(5);
    let mut suppressed = false;
    while !stop.load(Ordering::Acquire) {
        match session.samples.recv_timeout(Duration::from_millis(150)) {
            Ok(samples) => {
                if samples.is_empty() || stop.load(Ordering::Acquire) {
                    continue;
                }
                if super::actions::speech_active() {
                    if !suppressed {
                        suppressed = true;
                        unsafe { (session.api.reset)(session.recognizer) };
                    }
                    continue;
                }
                suppressed = false;
                let accepted = unsafe {
                    (session.api.accept_waveform_s)(
                        session.recognizer,
                        samples.as_ptr(),
                        samples.len() as i32,
                    )
                };
                if accepted == 1 {
                    let text = unsafe { json_text((session.api.result)(session.recognizer), "text") };
                    super::on_final(&app, &text);
                } else if last_partial.elapsed() >= Duration::from_millis(350) {
                    last_partial = Instant::now();
                    let text = unsafe {
                        json_text((session.api.partial_result)(session.recognizer), "partial")
                    };
                    super::on_partial(&app, &text);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    drop(stream);
}

fn resource_dir(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        let dir = simplify_path(dir);
        candidates.push(dir.join("resources").join("vosk"));
        candidates.push(dir.join("vosk"));
    }
    candidates.push(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("vosk"),
    );
    candidates.into_iter().find(|candidate| {
        candidate.join("model").join("am").is_dir()
            && candidate.join("model").join("conf").is_dir()
    })
}

/// Tauri returns extended-length paths (`\\?\D:\...`) on Windows, which Vosk
/// cannot open. Strip the prefix before handing paths to the C library.
fn simplify_path(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy().to_string();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path
    }
}

// ---------------------------------------------------------------------------
// Microphone
// ---------------------------------------------------------------------------

fn build_microphone(device_name: &Option<String>) -> Result<(cpal::Stream, mpsc::Receiver<Vec<i16>>), String> {
    let host = cpal::default_host();
    let device = device_name
        .as_deref()
        .filter(|name| !name.is_empty())
        .and_then(|name| {
            host.input_devices().ok().and_then(|mut devices| {
                devices.find(|device| {
                    device
                        .description()
                        .map(|description| description.name() == name)
                        .unwrap_or(false)
                })
            })
        })
        .or_else(|| host.default_input_device())
        .ok_or("Микрофон не найден.")?;
    let supported = device
        .default_input_config()
        .map_err(|error| format!("Не удалось открыть микрофон: {error}"))?;
    let sample_format = supported.sample_format();
    let channels = supported.channels();
    let rate = supported.sample_rate();
    let config: cpal::StreamConfig = supported.config();
    let (tx, rx) = mpsc::channel::<Vec<i16>>();

    let stream = match sample_format {
        cpal::SampleFormat::F32 => build_stream::<f32>(&device, config, channels, rate, tx),
        cpal::SampleFormat::I16 => build_stream::<i16>(&device, config, channels, rate, tx),
        cpal::SampleFormat::U16 => build_stream::<u16>(&device, config, channels, rate, tx),
        other => Err(format!("Формат микрофона {other} не поддерживается.")),
    }?;
    Ok((stream, rx))
}

trait ToF32 {
    fn to_f32(self) -> f32;
}

impl ToF32 for f32 {
    fn to_f32(self) -> f32 {
        self
    }
}
impl ToF32 for i16 {
    fn to_f32(self) -> f32 {
        self as f32 / i16::MAX as f32
    }
}
impl ToF32 for u16 {
    fn to_f32(self) -> f32 {
        (self as f32 - 32_768.0) / 32_768.0
    }
}

fn build_stream<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    channels: u16,
    rate: u32,
    tx: mpsc::Sender<Vec<i16>>,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample + ToF32 + Send + 'static,
{
    let mut resampler = Resampler::new(rate, 16_000);
    let channels = usize::from(channels.max(1));
    device
        .build_input_stream::<T, _, _>(
            config,
            move |data: &[T], _| {
                let mut mono = Vec::with_capacity(data.len() / channels + 1);
                for frame in data.chunks(channels) {
                    let sum: f32 = frame.iter().map(|sample| sample.to_f32()).sum();
                    mono.push(sum / channels as f32);
                }
                let samples = resampler.process(&mono);
                if !samples.is_empty() {
                    let _ = tx.send(samples);
                }
            },
            |error| eprintln!("voice: audio stream error: {error}"),
            None,
        )
        .map_err(|error| format!("Не удалось открыть поток микрофона: {error}"))
}

/// Linear resampler from the device rate to 16 kHz, carrying phase between chunks.
struct Resampler {
    step: f64,
    position: f64,
    last: f32,
}

impl Resampler {
    fn new(from: u32, to: u32) -> Self {
        Self {
            step: f64::from(from.max(1)) / f64::from(to.max(1)),
            position: 0.0,
            last: 0.0,
        }
    }

    fn process(&mut self, input: &[f32]) -> Vec<i16> {
        if input.is_empty() {
            return Vec::new();
        }
        let length = input.len() as f64;
        let mut out = Vec::with_capacity((length / self.step) as usize + 2);
        while self.position < length {
            let index = self.position.floor();
            let fraction = (self.position - index) as f32;
            let left = if index < 0.0 {
                self.last
            } else {
                input[index as usize]
            };
            let right = if index + 1.0 < length {
                input[(index + 1.0) as usize]
            } else {
                left
            };
            let sample = left + (right - left) * fraction;
            out.push((sample.clamp(-1.0, 1.0) * i16::MAX as f32) as i16);
            self.position += self.step;
        }
        self.position -= length;
        self.last = *input.last().unwrap();
        out
    }
}

// ---------------------------------------------------------------------------
// Vosk C API
// ---------------------------------------------------------------------------

type ModelNew = unsafe extern "C" fn(*const c_char) -> *mut c_void;
type ModelFree = unsafe extern "C" fn(*mut c_void);
type RecognizerNew = unsafe extern "C" fn(*mut c_void, f32) -> *mut c_void;
type RecognizerAccept = unsafe extern "C" fn(*mut c_void, *const i16, i32) -> i32;
type RecognizerJson = unsafe extern "C" fn(*mut c_void) -> *const c_char;
type RecognizerFree = unsafe extern "C" fn(*mut c_void);
type RecognizerReset = unsafe extern "C" fn(*mut c_void);
type SetLogLevel = unsafe extern "C" fn(i32);

struct VoskApi {
    _library: Library,
    model_new: ModelNew,
    model_free: ModelFree,
    recognizer_new: RecognizerNew,
    accept_waveform_s: RecognizerAccept,
    result: RecognizerJson,
    partial_result: RecognizerJson,
    reset: RecognizerReset,
    recognizer_free: RecognizerFree,
    set_log_level: SetLogLevel,
}

impl VoskApi {
    unsafe fn load(path: &Path) -> Result<Self, String> {
        let library = Library::new(path)
            .map_err(|error| format!("Не удалось загрузить libvosk: {error}"))?;

        macro_rules! symbol {
            ($name:literal, $ty:ty) => {{
                let symbol: Symbol<'_, $ty> = library
                    .get($name)
                    .map_err(|error| format!("В libvosk нет функции {}: {error}", stringify!($name)))?;
                *symbol
            }};
        }

        Ok(Self {
            model_new: symbol!(b"vosk_model_new\0", ModelNew),
            model_free: symbol!(b"vosk_model_free\0", ModelFree),
            recognizer_new: symbol!(b"vosk_recognizer_new\0", RecognizerNew),
            accept_waveform_s: symbol!(b"vosk_recognizer_accept_waveform_s\0", RecognizerAccept),
            result: symbol!(b"vosk_recognizer_result\0", RecognizerJson),
            partial_result: symbol!(b"vosk_recognizer_partial_result\0", RecognizerJson),
            reset: symbol!(b"vosk_recognizer_reset\0", RecognizerReset),
            recognizer_free: symbol!(b"vosk_recognizer_free\0", RecognizerFree),
            set_log_level: symbol!(b"vosk_set_log_level\0", SetLogLevel),
            _library: library,
        })
    }
}

struct VoskSession {
    api: VoskApi,
    model: *mut c_void,
    recognizer: *mut c_void,
    samples: mpsc::Receiver<Vec<i16>>,
}

impl VoskSession {
    fn open(directory: &Path, samples: mpsc::Receiver<Vec<i16>>) -> Result<Self, String> {
        let dll = directory.join(if cfg!(windows) {
            "libvosk.dll"
        } else if cfg!(target_os = "macos") {
            "libvosk.dylib"
        } else {
            "libvosk.so"
        });
        unsafe {
            let api = VoskApi::load(&dll)?;
            (api.set_log_level)(-1);

            let model_path = directory.join("model");
            let model_path = to_c_string(&model_path.to_string_lossy());
            let model = (api.model_new)(model_path.as_ptr());
            if model.is_null() {
                return Err("Не удалось загрузить русскую модель Vosk.".into());
            }
            let recognizer = (api.recognizer_new)(model, 16_000.0);
            if recognizer.is_null() {
                (api.model_free)(model);
                return Err("Не удалось создать распознаватель Vosk.".into());
            }
            Ok(Self {
                api,
                model,
                recognizer,
                samples,
            })
        }
    }
}

impl Drop for VoskSession {
    fn drop(&mut self) {
        unsafe {
            (self.api.recognizer_free)(self.recognizer);
            (self.api.model_free)(self.model);
        }
    }
}

unsafe fn json_text(json: *const c_char, key: &str) -> String {
    if json.is_null() {
        return String::new();
    }
    let text = std::ffi::CStr::from_ptr(json).to_string_lossy().to_string();
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|value| value.get(key).and_then(|value| value.as_str()).map(str::to_string))
        .unwrap_or_default()
}

fn to_c_string(text: &str) -> std::ffi::CString {
    std::ffi::CString::new(text.replace('\0', "").into_bytes()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::Resampler;

    #[test]
    fn resampler_passes_through_at_same_rate() {
        let mut resampler = Resampler::new(16_000, 16_000);
        let output = resampler.process(&[0.5, -0.5, 0.25]);
        assert_eq!(output.len(), 3);
        assert_eq!(output[0], (0.5f32 * i16::MAX as f32) as i16);
        assert_eq!(output[1], (-0.5f32 * i16::MAX as f32) as i16);
    }

    #[test]
    fn resampler_halves_sample_count() {
        let mut resampler = Resampler::new(32_000, 16_000);
        let output = resampler.process(&vec![0.0f32; 320]);
        assert!((output.len() as i32 - 160).abs() <= 1, "got {}", output.len());
    }

    #[test]
    fn resampler_keeps_phase_between_chunks() {
        let mut resampler = Resampler::new(48_000, 16_000);
        let first = resampler.process(&[1.0f32; 480]);
        let second = resampler.process(&[1.0f32; 480]);
        assert!((first.len() + second.len()) as i32 - 320 <= 1);
    }
}

