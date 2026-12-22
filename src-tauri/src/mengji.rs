use std::{
    collections::BTreeMap,
    fs,
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::desktop::{self, Character, Desktop, PreferenceChange};

const HOUR_MS: u64 = 3_600_000;
const MINUTE_MS: u64 = 60_000;
const MAX_DECAY_HOURS: u64 = 24;
const START_COINS: i64 = 100;
const MAX_TASK_TITLE: usize = 60;
const MAX_TASK_HISTORY: usize = 20;
const MAX_TASKS_KEPT: usize = 80;
const MAX_CUSTOM_PET_BYTES: usize = 3 * 1024 * 1024;

pub const PET_YIER: &str = "yier";
pub const PET_BUBU: &str = "bubu";

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Pet vitals and progression
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct PetVitals {
    level: u32,
    exp: u32,
    mood: u8,
    satiety: u8,
    health: u8,
}

impl PetVitals {
    fn fresh() -> Self {
        Self {
            level: 1,
            exp: 0,
            mood: 80,
            satiety: 75,
            health: 100,
        }
    }
}

impl Default for PetVitals {
    fn default() -> Self {
        Self::fresh()
    }
}

fn exp_needed(level: u32) -> u32 {
    50 + (level.max(1) - 1) * 30
}

/// Adds experience and returns how many levels the pet gained.
fn add_exp(vitals: &mut PetVitals, gained: u32) -> u32 {
    let mut levels = 0;
    vitals.exp = vitals.exp.saturating_add(gained);
    loop {
        let need = exp_needed(vitals.level);
        if vitals.exp >= need {
            vitals.exp -= need;
            vitals.level = vitals.level.saturating_add(1);
            levels += 1;
        } else {
            break;
        }
    }
    levels
}

fn clamp_delta(value: u8, delta: i16) -> u8 {
    (i16::from(value) + delta).clamp(0, 100) as u8
}

// ---------------------------------------------------------------------------
// Tasks, shop and achievements
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkTask {
    id: String,
    title: String,
    minutes: u16,
    started_at: u64,
    ends_at: u64,
    status: String,
    completed_at: Option<u64>,
    reward_coins: i64,
    reward_exp: u32,
}

fn task_reward(minutes: u16) -> (i64, u32) {
    match minutes {
        180 => (100, 70),
        60 => (30, 20),
        _ => (15, 8),
    }
}

#[derive(Clone, Copy)]
struct ShopDef {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    price: i64,
    category: &'static str,
    icon: &'static str,
    effect_text: &'static str,
    satiety: i16,
    mood: i16,
    health: i16,
    exp: u32,
    interact: Option<&'static str>,
}

const SHOP: &[ShopDef] = &[
    ShopDef {
        id: "noodle",
        name: "Лапша",
        description: "Тёплая лапша — любимое лакомство Иэр.",
        price: 10,
        category: "food",
        icon: "🍜",
        effect_text: "+18 сытости · +6 настроения · +4 опыта",
        satiety: 18,
        mood: 6,
        health: 0,
        exp: 4,
        interact: Some("noodle"),
    },
    ShopDef {
        id: "drumstick",
        name: "Куриная ножка",
        description: "Сытная награда после долгой задачи.",
        price: 18,
        category: "food",
        icon: "🍗",
        effect_text: "+30 сытости · +10 настроения · +8 опыта",
        satiety: 30,
        mood: 10,
        health: 0,
        exp: 8,
        interact: Some("drumstick"),
    },
    ShopDef {
        id: "tea",
        name: "Горячий чай",
        description: "Согревает и успокаивает питомца.",
        price: 12,
        category: "drink",
        icon: "🍵",
        effect_text: "+12 настроения · +5 сытости · +2 здоровья · +3 опыта",
        satiety: 5,
        mood: 12,
        health: 2,
        exp: 3,
        interact: Some("tea"),
    },
    ShopDef {
        id: "boba",
        name: "Бабл-ти",
        description: "Сладкий напиток для хорошего настроения.",
        price: 16,
        category: "drink",
        icon: "🧋",
        effect_text: "+18 настроения · +8 сытости · +5 опыта",
        satiety: 8,
        mood: 18,
        health: 0,
        exp: 5,
        interact: Some("boba"),
    },
    ShopDef {
        id: "bandage",
        name: "Бинт",
        description: "Первая помощь при мелких неприятностях.",
        price: 15,
        category: "medicine",
        icon: "🩹",
        effect_text: "+20 здоровья · +2 настроения",
        satiety: 0,
        mood: 2,
        health: 20,
        exp: 0,
        interact: None,
    },
    ShopDef {
        id: "medicine",
        name: "Лекарство",
        description: "Витамины и микстура для бодрости питомца.",
        price: 25,
        category: "medicine",
        icon: "💊",
        effect_text: "+35 здоровья · +8 настроения · +3 опыта",
        satiety: 0,
        mood: 8,
        health: 35,
        exp: 3,
        interact: None,
    },
    ShopDef {
        id: "medkit",
        name: "Аптечка",
        description: "Полный набор для восстановления сил.",
        price: 35,
        category: "medicine",
        icon: "🧰",
        effect_text: "+50 здоровья · +5 настроения · +4 опыта",
        satiety: 0,
        mood: 5,
        health: 50,
        exp: 4,
        interact: None,
    },
];

fn shop_def(id: &str) -> Option<&'static ShopDef> {
    SHOP.iter().find(|def| def.id == id)
}

/// Reward in coins granted for unlocking an achievement.
pub(crate) const ACHIEVEMENTS: &[(&str, i64)] = &[
    ("first_task", 20),
    ("five_tasks", 60),
    ("hour_worker", 30),
    ("three_hours", 70),
    ("well_fed", 15),
    ("caregiver", 20),
    ("level_two", 40),
    ("weather_city", 15),
    ("collector", 25),
];

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Stats {
    tasks_completed: u32,
    total_work_minutes: u32,
    food_used: u32,
    meds_used: u32,
    coins_earned: i64,
}

fn achievement_met(id: &str, state: &SavedState) -> bool {
    match id {
        "first_task" => state.stats.tasks_completed >= 1,
        "five_tasks" => state.stats.tasks_completed >= 5,
        "hour_worker" => state.stats.total_work_minutes >= 60,
        "three_hours" => state.stats.total_work_minutes >= 180,
        "well_fed" => state.stats.food_used >= 1,
        "caregiver" => state.stats.meds_used >= 1,
        "level_two" => state.pets.values().any(|vitals| vitals.level >= 2),
        "weather_city" => state.weather.is_some(),
        "collector" => !state.custom_pets.is_empty(),
        _ => false,
    }
}

fn evaluate_achievements(state: &mut SavedState, now: u64) -> Vec<String> {
    let mut newly = Vec::new();
    for (id, reward) in ACHIEVEMENTS {
        if state.unlocked.contains_key(*id) || !achievement_met(id, state) {
            continue;
        }
        state.unlocked.insert((*id).to_string(), now);
        state.coins += *reward;
        state.stats.coins_earned += *reward;
        newly.push((*id).to_string());
    }
    newly
}

// ---------------------------------------------------------------------------
// Weather cache
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CityInfo {
    name: String,
    #[serde(default)]
    country: Option<String>,
    #[serde(default)]
    admin1: Option<String>,
    latitude: f64,
    longitude: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherCurrent {
    temperature: f64,
    apparent_temperature: f64,
    humidity: f64,
    weather_code: u16,
    wind_speed: f64,
    is_day: bool,
    precipitation: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherDay {
    date: String,
    weather_code: u16,
    temp_max: f64,
    temp_min: f64,
    #[serde(default)]
    precipitation_probability: Option<f64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherHour {
    time: String,
    temperature: f64,
    weather_code: u16,
    #[serde(default)]
    precipitation_probability: Option<f64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherCache {
    city: CityInfo,
    #[serde(default)]
    timezone: Option<String>,
    current: WeatherCurrent,
    daily: Vec<WeatherDay>,
    hourly: Vec<WeatherHour>,
    #[serde(default)]
    fetched_at: u64,
}

// ---------------------------------------------------------------------------
// Saved state
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct CustomPet {
    id: String,
    name: String,
    file_name: String,
    added_at: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct SavedState {
    coins: i64,
    active_pet: String,
    pets: BTreeMap<String, PetVitals>,
    tasks: Vec<WorkTask>,
    inventory: BTreeMap<String, u32>,
    unlocked: BTreeMap<String, u64>,
    stats: Stats,
    weather: Option<WeatherCache>,
    custom_pets: Vec<CustomPet>,
    last_decay_at: u64,
}

impl Default for SavedState {
    fn default() -> Self {
        let mut pets = BTreeMap::new();
        pets.insert(PET_YIER.to_string(), PetVitals::fresh());
        pets.insert(PET_BUBU.to_string(), PetVitals::fresh());
        Self {
            coins: START_COINS,
            active_pet: PET_YIER.to_string(),
            pets,
            tasks: Vec::new(),
            inventory: BTreeMap::new(),
            unlocked: BTreeMap::new(),
            stats: Stats::default(),
            weather: None,
            custom_pets: Vec::new(),
            last_decay_at: 0,
        }
    }
}

fn normalize(state: &mut SavedState, now: u64) -> bool {
    let mut changed = false;

    if state.last_decay_at == 0 {
        state.last_decay_at = now;
        changed = true;
    }
    if state.coins < 0 {
        state.coins = 0;
        changed = true;
    }
    if state.active_pet != PET_YIER && state.active_pet != PET_BUBU {
        state.active_pet = PET_YIER.to_string();
        changed = true;
    }
    for id in [PET_YIER, PET_BUBU] {
        let entry = state.pets.entry(id.to_string()).or_insert_with(PetVitals::fresh);
        if entry.level == 0 {
            entry.level = 1;
            changed = true;
        }
        let exp_limit = exp_needed(entry.level).saturating_mul(4);
        if entry.exp > exp_limit {
            entry.exp = exp_limit;
            changed = true;
        }
        for value in [&mut entry.mood, &mut entry.satiety, &mut entry.health] {
            if *value > 100 {
                *value = 100;
                changed = true;
            }
        }
    }
    changed
}

/// Applies gentle offline decay: pets get hungry and bored over time.
fn apply_decay(state: &mut SavedState, now: u64) -> bool {
    if state.last_decay_at == 0 {
        state.last_decay_at = now;
        return true;
    }
    if now <= state.last_decay_at {
        return false;
    }
    let elapsed_hours = (now - state.last_decay_at) / HOUR_MS;
    if elapsed_hours == 0 {
        return false;
    }
    let hours = elapsed_hours.min(MAX_DECAY_HOURS) as u32;
    for vitals in state.pets.values_mut() {
        vitals.satiety = vitals.satiety.saturating_sub((5 * hours).min(255) as u8);
        vitals.mood = vitals
            .mood
            .saturating_sub((3 * hours).min(255) as u8)
            .max(10);
        if vitals.satiety < 20 {
            vitals.health = vitals.health.saturating_sub((4 * hours).min(255) as u8);
        } else if vitals.health < 100 {
            vitals.health = vitals
                .health
                .saturating_add((2 * hours).min(255) as u8)
                .min(100);
        }
    }
    state.last_decay_at = if elapsed_hours > MAX_DECAY_HOURS {
        now
    } else {
        state.last_decay_at + u64::from(hours) * HOUR_MS
    };
    true
}

// ---------------------------------------------------------------------------
// State manager
// ---------------------------------------------------------------------------

struct StateFile {
    path: PathBuf,
    saved: SavedState,
}

pub struct StateManager {
    file: Mutex<StateFile>,
    custom_dir: PathBuf,
}

impl StateManager {
    fn lock(&self) -> std::sync::MutexGuard<'_, StateFile> {
        self.file.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn save_locked(file: &StateFile) -> Result<(), String> {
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

pub fn init(app: &AppHandle) {
    let base = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let path = base.join("mengji-state.json");
    let custom_dir = base.join("custom_pets");
    let _ = fs::create_dir_all(&custom_dir);
    let now = now_ms();
    let mut saved = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|error| {
            eprintln!("failed to read Mengji state: {error}");
            SavedState::default()
        }),
        Err(error) => {
            if error.kind() != std::io::ErrorKind::NotFound {
                eprintln!("failed to open Mengji state: {error}");
            }
            SavedState::default()
        }
    };
    let mut dirty = normalize(&mut saved, now);
    dirty |= apply_decay(&mut saved, now);
    let mgr = StateManager {
        file: Mutex::new(StateFile { path, saved }),
        custom_dir,
    };
    if dirty {
        let guard = mgr.lock();
        if let Err(error) = save_locked(&guard) {
            eprintln!("failed to save Mengji state: {error}");
        }
    }
    app.manage(mgr);
}

fn sync_with_desktop(app: &AppHandle, saved: &mut SavedState) -> bool {
    let character = app
        .try_state::<Desktop>()
        .map(|desktop| desktop.current_character())
        .unwrap_or(Character::一二);
    let active = match character {
        Character::一二 => PET_YIER,
        Character::布布 => PET_BUBU,
    };
    if saved.active_pet != active {
        saved.active_pet = active.to_string();
        true
    } else {
        false
    }
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PetDto {
    id: String,
    name: String,
    character: String,
    level: u32,
    exp: u32,
    exp_to_next: u32,
    mood: u8,
    satiety: u8,
    health: u8,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShopItemDto {
    id: String,
    name: String,
    description: String,
    price: i64,
    category: String,
    icon: String,
    effect_text: String,
    owned: u32,
    affordable: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPetDto {
    id: String,
    name: String,
    added_at: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MengjiStateDto {
    app_version: String,
    coins: i64,
    active_pet: String,
    pets: Vec<PetDto>,
    active_task: Option<WorkTask>,
    task_history: Vec<WorkTask>,
    shop: Vec<ShopItemDto>,
    unlocked: BTreeMap<String, u64>,
    stats: Stats,
    weather: Option<WeatherCache>,
    custom_pets: Vec<CustomPetDto>,
}

fn pet_dto(id: &str, name: &str, character: &str, vitals: Option<&PetVitals>) -> PetDto {
    let vitals = vitals.cloned().unwrap_or_default();
    PetDto {
        id: id.to_string(),
        name: name.to_string(),
        character: character.to_string(),
        level: vitals.level,
        exp: vitals.exp,
        exp_to_next: exp_needed(vitals.level),
        mood: vitals.mood,
        satiety: vitals.satiety,
        health: vitals.health,
    }
}

fn build_dto(app: &AppHandle, saved: &SavedState) -> MengjiStateDto {
    let pets = vec![
        pet_dto(PET_YIER, "Иэр", "一二", saved.pets.get(PET_YIER)),
        pet_dto(PET_BUBU, "Бубу", "布布", saved.pets.get(PET_BUBU)),
    ];
    let shop = SHOP
        .iter()
        .map(|def| ShopItemDto {
            id: def.id.to_string(),
            name: def.name.to_string(),
            description: def.description.to_string(),
            price: def.price,
            category: def.category.to_string(),
            icon: def.icon.to_string(),
            effect_text: def.effect_text.to_string(),
            owned: saved.inventory.get(def.id).copied().unwrap_or(0),
            affordable: saved.coins >= def.price,
        })
        .collect();
    let active_task = saved
        .tasks
        .iter()
        .rev()
        .find(|task| task.status == "active")
        .cloned();
    let task_history = saved
        .tasks
        .iter()
        .rev()
        .filter(|task| task.status != "active")
        .take(MAX_TASK_HISTORY)
        .cloned()
        .collect();
    let custom_pets = saved
        .custom_pets
        .iter()
        .map(|pet| CustomPetDto {
            id: pet.id.clone(),
            name: pet.name.clone(),
            added_at: pet.added_at,
        })
        .collect();
    MengjiStateDto {
        app_version: app.package_info().version.to_string(),
        coins: saved.coins,
        active_pet: saved.active_pet.clone(),
        pets,
        active_task,
        task_history,
        shop,
        unlocked: saved.unlocked.clone(),
        stats: saved.stats.clone(),
        weather: saved.weather.clone(),
        custom_pets,
    }
}

fn snapshot(app: &AppHandle, mgr: &StateManager) -> MengjiStateDto {
    let mut file = mgr.lock();
    let now = now_ms();
    let mut dirty = apply_decay(&mut file.saved, now);
    dirty |= sync_with_desktop(app, &mut file.saved);
    let dto = build_dto(app, &file.saved);
    if dirty {
        if let Err(error) = save_locked(&file) {
            eprintln!("failed to save Mengji state: {error}");
        }
    }
    dto
}

fn mutate<F>(app: &AppHandle, mgr: &StateManager, action: F) -> Result<MengjiStateDto, String>
where
    F: FnOnce(&mut SavedState, u64) -> Result<(), String>,
{
    let mut file = mgr.lock();
    let now = now_ms();
    apply_decay(&mut file.saved, now);
    sync_with_desktop(app, &mut file.saved);
    action(&mut file.saved, now)?;
    save_locked(&file)?;
    let dto = build_dto(app, &file.saved);
    drop(file);
    let _ = app.emit("mengji-state-updated", &dto);
    Ok(dto)
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_mengji_state(app: AppHandle, mgr: State<StateManager>) -> Result<MengjiStateDto, String> {
    Ok(snapshot(&app, &mgr))
}

#[tauri::command]
pub fn start_work_task(
    app: AppHandle,
    mgr: State<StateManager>,
    title: String,
    minutes: u16,
) -> Result<MengjiStateDto, String> {
    let clean: String = title.trim().chars().take(MAX_TASK_TITLE).collect();
    if clean.is_empty() {
        return Err("Введите название задачи".into());
    }
    if minutes != 60 && minutes != 180 {
        return Err("Доступны задачи на 1 час или 3 часа".into());
    }
    mutate(&app, &mgr, move |saved, now| {
        if saved.tasks.iter().any(|task| task.status == "active") {
            return Err("Сначала завершите или отмените текущую задачу".into());
        }
        let (reward_coins, reward_exp) = task_reward(minutes);
        saved.tasks.push(WorkTask {
            id: format!("task-{now}"),
            title: clean,
            minutes,
            started_at: now,
            ends_at: now + u64::from(minutes) * MINUTE_MS,
            status: "active".into(),
            completed_at: None,
            reward_coins,
            reward_exp,
        });
        if saved.tasks.len() > MAX_TASKS_KEPT {
            let excess = saved.tasks.len() - MAX_TASKS_KEPT;
            saved.tasks.drain(0..excess);
        }
        Ok(())
    })
}

#[tauri::command]
pub fn finish_work_task(
    app: AppHandle,
    mgr: State<StateManager>,
    id: String,
) -> Result<MengjiStateDto, String> {
    let result = mutate(&app, &mgr, move |saved, now| {
        let Some(index) = saved.tasks.iter().position(|task| task.id == id) else {
            return Err("Задача не найдена".into());
        };
        if saved.tasks[index].status != "active" {
            return Err("Эта задача уже завершена".into());
        }
        let ends_at = saved.tasks[index].ends_at;
        if now < ends_at {
            let left_minutes = ((ends_at - now) + MINUTE_MS - 1) / MINUTE_MS;
            return Err(format!(
                "Таймер ещё не завершён: осталось {left_minutes} мин."
            ));
        }
        let minutes = saved.tasks[index].minutes;
        let reward_coins = saved.tasks[index].reward_coins;
        let reward_exp = saved.tasks[index].reward_exp;
        saved.tasks[index].status = "done".into();
        saved.tasks[index].completed_at = Some(now);

        saved.coins += reward_coins;
        saved.stats.coins_earned += reward_coins;
        saved.stats.tasks_completed += 1;
        saved.stats.total_work_minutes += u32::from(minutes);

        let active = saved.active_pet.clone();
        if let Some(vitals) = saved.pets.get_mut(&active) {
            let care_cost: u8 = if minutes >= 180 { 20 } else { 8 };
            vitals.satiety = vitals.satiety.saturating_sub(care_cost);
            vitals.mood = vitals.mood.saturating_add(5).min(100);
            add_exp(vitals, reward_exp);
        }
        evaluate_achievements(saved, now);
        Ok(())
    })?;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("pet-interact", "cheekRub");
    }
    Ok(result)
}

#[tauri::command]
pub fn cancel_work_task(
    app: AppHandle,
    mgr: State<StateManager>,
    id: String,
) -> Result<MengjiStateDto, String> {
    mutate(&app, &mgr, move |saved, now| {
        let Some(task) = saved.tasks.iter_mut().find(|task| task.id == id) else {
            return Err("Задача не найдена".into());
        };
        if task.status != "active" {
            return Err("Эта задача уже завершена".into());
        }
        task.status = "cancelled".into();
        task.completed_at = Some(now);
        Ok(())
    })
}

#[tauri::command]
pub fn buy_shop_item(
    app: AppHandle,
    mgr: State<StateManager>,
    item_id: String,
) -> Result<MengjiStateDto, String> {
    let def = shop_def(&item_id).ok_or_else(|| "Товар не найден".to_string())?;
    mutate(&app, &mgr, move |saved, _now| {
        if saved.coins < def.price {
            return Err(format!(
                "Не хватает монет: нужно ещё {}",
                def.price - saved.coins
            ));
        }
        saved.coins -= def.price;
        *saved
            .inventory
            .entry(def.id.to_string())
            .or_insert(0) = saved.inventory.get(def.id).copied().unwrap_or(0) + 1;
        Ok(())
    })
}

#[tauri::command]
pub fn use_shop_item(
    app: AppHandle,
    mgr: State<StateManager>,
    item_id: String,
) -> Result<MengjiStateDto, String> {
    let def = shop_def(&item_id).ok_or_else(|| "Товар не найден".to_string())?;
    let result = mutate(&app, &mgr, move |saved, now| {
        let owned = saved.inventory.get(def.id).copied().unwrap_or(0);
        if owned == 0 {
            return Err("Этого предмета нет в инвентаре".into());
        }
        if owned <= 1 {
            saved.inventory.remove(def.id);
        } else {
            saved.inventory.insert(def.id.to_string(), owned - 1);
        }
        let active = saved.active_pet.clone();
        if let Some(vitals) = saved.pets.get_mut(&active) {
            vitals.satiety = clamp_delta(vitals.satiety, def.satiety);
            vitals.mood = clamp_delta(vitals.mood, def.mood);
            vitals.health = clamp_delta(vitals.health, def.health);
            if def.exp > 0 {
                add_exp(vitals, def.exp);
            }
        }
        if def.category == "medicine" {
            saved.stats.meds_used += 1;
        } else {
            saved.stats.food_used += 1;
        }
        evaluate_achievements(saved, now);
        Ok(())
    })?;
    if let Some(interaction) = def.interact {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.emit("pet-interact", interaction);
        }
    }
    Ok(result)
}

#[tauri::command]
pub fn set_active_pet(
    app: AppHandle,
    mgr: State<StateManager>,
    pet_id: String,
) -> Result<MengjiStateDto, String> {
    let (normalized, character) = match pet_id.as_str() {
        PET_YIER => (PET_YIER, Character::一二),
        PET_BUBU => (PET_BUBU, Character::布布),
        _ => return Err("Неизвестный питомец".into()),
    };
    {
        let desktop = app.state::<Desktop>();
        desktop::set_pet_preference(app.clone(), desktop, PreferenceChange::Character(character))?;
    }
    mutate(&app, &mgr, move |saved, _now| {
        saved.active_pet = normalized.to_string();
        Ok(())
    })
}

fn show_weather_detail(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("weather-detail") {
        window.unminimize()?;
        window.show()?;
        return window.set_focus();
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "weather-detail")
        .expect("weather-detail window is configured")
        .clone();
    let window = tauri::WebviewWindowBuilder::from_config(app, &config)?.build()?;
    window.show()?;
    window.set_focus()
}

#[tauri::command]
pub async fn open_weather_detail(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || show_weather_detail(&app))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_weather_state(mgr: State<StateManager>) -> Option<WeatherCache> {
    mgr.lock().saved.weather.clone()
}

#[tauri::command]
pub fn save_weather_state(
    app: AppHandle,
    mgr: State<StateManager>,
    mut weather: WeatherCache,
) -> Result<MengjiStateDto, String> {
    if weather.city.name.trim().is_empty() {
        return Err("Не указан город".into());
    }
    if !weather.city.latitude.is_finite() || !weather.city.longitude.is_finite() {
        return Err("Некорректные координаты города".into());
    }
    if weather.fetched_at == 0 {
        weather.fetched_at = now_ms();
    }
    let dto = mutate(&app, &mgr, move |saved, now| {
        saved.weather = Some(weather);
        evaluate_achievements(saved, now);
        Ok(())
    })?;
    if let Some(cache) = &dto.weather {
        let _ = app.emit("weather-updated", cache);
    }
    Ok(dto)
}

#[tauri::command]
pub fn add_custom_pet(
    app: AppHandle,
    mgr: State<StateManager>,
    name: String,
    mime: String,
    data_base64: String,
) -> Result<MengjiStateDto, String> {
    let payload = data_base64
        .split_once(',')
        .map(|(_, data)| data)
        .unwrap_or(data_base64.as_str());
    let bytes = BASE64
        .decode(payload.trim())
        .map_err(|_| "Не удалось прочитать изображение".to_string())?;
    if bytes.is_empty() {
        return Err("Файл пуст".into());
    }
    if bytes.len() > MAX_CUSTOM_PET_BYTES {
        return Err("Изображение слишком большое: максимум 3 МБ".into());
    }
    let ext = match mime.as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => return Err("Поддерживаются PNG, JPEG, GIF и WebP".into()),
    };
    let clean_name: String = name.trim().chars().take(40).collect();
    let clean_name = if clean_name.is_empty() {
        "Мой питомец".to_string()
    } else {
        clean_name
    };
    let now = now_ms();
    let id = format!("custom-{now}-{}", std::process::id());
    let file_name = format!("{id}.{ext}");
    fs::create_dir_all(&mgr.custom_dir).map_err(|error| error.to_string())?;
    let disk_path = mgr.custom_dir.join(&file_name);
    fs::write(&disk_path, &bytes).map_err(|error| format!("Не удалось сохранить изображение: {error}"))?;
    let result = mutate(&app, &mgr, move |saved, now| {
        saved.custom_pets.push(CustomPet {
            id: id.clone(),
            name: clean_name,
            file_name,
            added_at: now,
        });
        evaluate_achievements(saved, now);
        Ok(())
    });
    if result.is_err() {
        let _ = fs::remove_file(&disk_path);
    }
    result
}

#[tauri::command]
pub fn get_custom_pet_image(mgr: State<StateManager>, id: String) -> Result<String, String> {
    let path = {
        let file = mgr.lock();
        let pet = file
            .saved
            .custom_pets
            .iter()
            .find(|pet| pet.id == id)
            .ok_or_else(|| "Питомец не найден".to_string())?;
        mgr.custom_dir.join(&pet.file_name)
    };
    let bytes = fs::read(&path).map_err(|error| error.to_string())?;
    let mime = match path.extension().and_then(|ext| ext.to_str()) {
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        _ => "image/jpeg",
    };
    Ok(format!("data:{mime};base64,{}", BASE64.encode(bytes)))
}

#[tauri::command]
pub fn remove_custom_pet(
    app: AppHandle,
    mgr: State<StateManager>,
    id: String,
) -> Result<MengjiStateDto, String> {
    let file_name = {
        let file = mgr.lock();
        file.saved
            .custom_pets
            .iter()
            .find(|pet| pet.id == id)
            .map(|pet| pet.file_name.clone())
    };
    let target_id = id.clone();
    let dto = mutate(&app, &mgr, move |saved, _now| {
        saved.custom_pets.retain(|pet| pet.id != target_id);
        Ok(())
    })?;
    if let Some(file_name) = file_name {
        let _ = fs::remove_file(mgr.custom_dir.join(file_name));
    }
    Ok(dto)
}

#[tauri::command]
pub fn reset_progress(
    app: AppHandle,
    mgr: State<StateManager>,
) -> Result<MengjiStateDto, String> {
    mutate(&app, &mgr, |saved, now| {
        let weather = saved.weather.clone();
        let custom_pets = saved.custom_pets.clone();
        let active_pet = saved.active_pet.clone();
        *saved = SavedState::default();
        saved.weather = weather;
        saved.custom_pets = custom_pets;
        saved.active_pet = active_pet;
        saved.last_decay_at = now;
        // Weather and the gallery survive a reset, so the achievements tied to
        // them stay unlocked; no reward is granted again to avoid farming coins.
        if saved.weather.is_some() {
            saved.unlocked.insert("weather_city".to_string(), now);
        }
        if !saved.custom_pets.is_empty() {
            saved.unlocked.insert("collector".to_string(), now);
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn levels_up_and_carries_experience() {
        let mut vitals = PetVitals::fresh();
        assert_eq!(exp_needed(1), 50);
        assert_eq!(add_exp(&mut vitals, 30), 0);
        assert_eq!((vitals.level, vitals.exp), (1, 30));
        assert_eq!(add_exp(&mut vitals, 25), 1);
        assert_eq!((vitals.level, vitals.exp), (2, 5));
        assert_eq!(exp_needed(2), 80);
    }

    #[test]
    fn decays_hunger_mood_and_health_over_hours() {
        let mut saved = SavedState::default();
        saved.last_decay_at = 1_000;
        saved.pets.get_mut(PET_YIER).unwrap().satiety = 10;
        saved.pets.get_mut(PET_BUBU).unwrap().mood = 12;
        assert!(apply_decay(&mut saved, 1_000 + 2 * HOUR_MS));
        let yier = saved.pets.get(PET_YIER).unwrap();
        assert_eq!(yier.satiety, 0);
        assert_eq!(yier.health, 92);
        let bubu = saved.pets.get(PET_BUBU).unwrap();
        assert_eq!(bubu.mood, 10);
        assert!(!apply_decay(&mut saved, 1_000 + 2 * HOUR_MS + 100));
    }

    #[test]
    fn rewards_and_achievements_are_consistent() {
        assert_eq!(task_reward(60), (30, 20));
        assert_eq!(task_reward(180), (100, 70));

        let mut saved = SavedState::default();
        let coins = saved.coins;
        saved.stats.tasks_completed = 1;
        let newly = evaluate_achievements(&mut saved, 42);
        assert_eq!(newly, vec!["first_task".to_string()]);
        assert_eq!(saved.coins, coins + 20);
        assert_eq!(saved.unlocked.get("first_task"), Some(&42));
        assert!(evaluate_achievements(&mut saved, 43).is_empty());
    }

    #[test]
    fn shop_items_are_valid_and_clamped() {
        for def in SHOP {
            assert!(def.price > 0);
            assert!(shop_def(def.id).is_some());
            assert!(!def.effect_text.is_empty());
        }
        assert!(shop_def("unknown").is_none());
        assert_eq!(clamp_delta(95, 18), 100);
        assert_eq!(clamp_delta(5, -12), 0);
    }

    #[test]
    fn normalize_restores_missing_pets_and_active_pet() {
        let mut saved: SavedState = serde_json::from_str(
            r#"{"coins":-5,"activePet":"unknown","pets":{"yier":{"level":0,"exp":0,"mood":250,"satiety":40,"health":100}}}"#,
        )
        .unwrap();
        assert!(normalize(&mut saved, 777));
        assert_eq!(saved.coins, 0);
        assert_eq!(saved.active_pet, PET_YIER);
        assert!(saved.pets.contains_key(PET_BUBU));
        let yier = saved.pets.get(PET_YIER).unwrap();
        assert_eq!((yier.level, yier.mood), (1, 100));
        assert_eq!(saved.last_decay_at, 777);
    }
}
