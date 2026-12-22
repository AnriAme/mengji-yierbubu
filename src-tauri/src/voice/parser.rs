//! Russian voice-command parsing. Pure text -> intent, no OS access,
//! so it can be unit-tested without a microphone.

use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum VoiceCommand {
    Time,
    Date,
    Weekday,
    Weather { city: Option<String> },
    StartTimer { minutes: u32, label: Option<String> },
    CancelTimer { all: bool },
    ListTimers,
    Power { action: PowerAction, minutes: u32 },
    CancelPower,
    OpenBrowser,
    OpenSite { url: String, name: String },
    OpenApp { app: AppTarget },
    Volume { action: VolumeAction },
    Media { action: MediaAction },
    LockScreen,
    Help,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PowerAction {
    Shutdown,
    Restart,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AppTarget {
    Explorer,
    Notepad,
    Calculator,
    Settings,
    Widgets,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum VolumeAction {
    Up,
    Down,
    Mute,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaAction {
    PlayPause,
    Next,
    Previous,
}

/// Normalizes recognized text: lower case, `ё` -> `е`, punctuation -> spaces.
pub fn normalize(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.to_lowercase().chars() {
        let replacement = match ch {
            'ё' => Some('е'),
            c if c.is_alphanumeric() => Some(c),
            _ => None,
        };
        match replacement {
            Some(c) => out.push(c),
            None => out.push(' '),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Default activation words. The leading word is stripped before parsing.
pub const DEFAULT_WAKE_WORDS: &[&str] = &["бубу", "дуду", "дуд", "иэр", "иер", "эй бубу"];

/// Removes a wake word when it appears at the start of the phrase.
pub fn strip_wake_word(text: &str, wake_words: &[String]) -> Option<String> {
    let normalized = normalize(text);
    let mut words: Vec<&str> = wake_words
        .iter()
        .map(|word| word.as_str())
        .filter(|word| !word.trim().is_empty())
        .collect();
    // Longest first so "эй бубу" wins over "бубу".
    words.sort_by_key(|word| std::cmp::Reverse(word.split_whitespace().count()));
    for word in words {
        let normalized_word = normalize(word);
        if normalized_word.is_empty() {
            continue;
        }
        if normalized == normalized_word {
            return Some(String::new());
        }
        if let Some(rest) = normalized.strip_prefix(&format!("{normalized_word} ")) {
            return Some(rest.trim().to_string());
        }
    }
    None
}

/// True when the text contains a wake word anywhere (used for partial results).
pub fn contains_wake_word(text: &str, wake_words: &[String]) -> bool {
    let normalized = format!(" {} ", normalize(text));
    wake_words.iter().any(|word| {
        let word = normalize(word);
        !word.is_empty() && normalized.contains(&format!(" {word} "))
    })
}

const UNITS: &[(&str, u32)] = &[
    ("ноль", 0),
    ("один", 1),
    ("одна", 1),
    ("одну", 1),
    ("два", 2),
    ("две", 2),
    ("три", 3),
    ("четыре", 4),
    ("пять", 5),
    ("шесть", 6),
    ("семь", 7),
    ("восемь", 8),
    ("девять", 9),
    ("десять", 10),
    ("одиннадцать", 11),
    ("двенадцать", 12),
    ("тринадцать", 13),
    ("четырнадцать", 14),
    ("пятнадцать", 15),
    ("шестнадцать", 16),
    ("семнадцать", 17),
    ("восемнадцать", 18),
    ("девятнадцать", 19),
];

const TENS: &[(&str, u32)] = &[
    ("двадцать", 20),
    ("тридцать", 30),
    ("сорок", 40),
    ("пятьдесят", 50),
    ("шестьдесят", 60),
    ("семьдесят", 70),
    ("восемьдесят", 80),
    ("девяносто", 90),
];

/// Parses a Russian cardinal number from a token run, e.g. "двадцать пять" -> 25.
fn parse_number_words(words: &[&str]) -> Option<u32> {
    let mut total: Option<u32> = None;
    let mut used = 0;
    for word in words {
        let lower = word.trim();
        if let Some(&(_, value)) = TENS.iter().find(|(name, _)| *name == lower) {
            total = Some(total.unwrap_or(0) + value);
            used += 1;
            continue;
        }
        if let Some(&(_, value)) = UNITS.iter().find(|(name, _)| *name == lower) {
            total = Some(total.unwrap_or(0) + value);
            used += 1;
            continue;
        }
        if lower == "сто" {
            total = Some(total.unwrap_or(0) + 100);
            used += 1;
            continue;
        }
        break;
    }
    if used == 0 {
        None
    } else {
        total
    }
}

/// Extracts a duration in minutes from "через 30 минут", "на 2 часа", "полчаса".
pub fn parse_duration_minutes(text: &str) -> Option<u32> {
    let tokens: Vec<&str> = text.split_whitespace().collect();
    for (index, token) in tokens.iter().enumerate() {
        if matches!(*token, "полчаса" | "пол") {
            if *token == "полчаса" || tokens.get(index + 1) == Some(&"часа") {
                return Some(30);
            }
        }
        if matches!(*token, "час" | "часа" | "часов" | "ч") {
            // Bare "час" without a number means one hour.
            let previous_is_number = index > 0
                && (tokens[index - 1].parse::<u32>().is_ok()
                    || parse_number_words(&tokens[..index]).is_some());
            if !previous_is_number {
                return Some(60);
            }
        }
    }
    for (index, token) in tokens.iter().enumerate() {
        let digits: Option<u32> = token.parse().ok();
        let number = digits.or_else(|| parse_number_words(&tokens[index..]));
        let Some(number) = number else { continue };
        let consumed = if digits.is_some() {
            1
        } else {
            tokens[index..]
                .iter()
                .take_while(|word| {
                    UNITS.iter().any(|(name, _)| name == *word)
                        || TENS.iter().any(|(name, _)| name == *word)
                        || **word == "сто"
                })
                .count()
                .max(1)
        };
        let unit = tokens.get(index + consumed).copied().unwrap_or("");
        let minutes = if unit.starts_with("час") || unit == "ч" {
            number.saturating_mul(60)
        } else if unit.starts_with("мин") || unit == "м" {
            number
        } else if unit.starts_with("сек") || unit == "с" {
            number / 60
        } else {
            continue;
        };
        if minutes > 0 {
            return Some(minutes.min(24 * 60));
        }
    }
    None
}

fn has_any(text: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| text.contains(needle))
}

/// Extracts the city after "погода в <город>" / "погода <город>".
fn extract_city(text: &str) -> Option<String> {
    let after = text
        .split_once("погода")
        .map(|(_, rest)| rest.trim())
        .or_else(|| text.split_once("прогноз").map(|(_, rest)| rest.trim()))?;
    let after = after.strip_prefix("во ").or_else(|| after.strip_prefix("в "))?;
    let city = after.trim();
    if city.is_empty() || city == "городе" {
        None
    } else {
        Some(city.to_string())
    }
}

pub fn parse_command(text: &str) -> VoiceCommand {
    let text = normalize(text);
    if text.is_empty() {
        return VoiceCommand::Unknown;
    }

    // Power: checked before "час"/"время" words to avoid misreading "через час".
    if has_any(&text, &["отмени выключение", "отмена выключения", "не выключай", "отмени перезагрузку"]) {
        return VoiceCommand::CancelPower;
    }
    let wants_restart = has_any(&text, &["перезагрузи", "перезагруз", "ребутни"]);
    let wants_shutdown = has_any(
        &text,
        &[
            "выключи компьютер",
            "выключи пк",
            "выключи ноутбук",
            "заверши работу",
            "выключение компьютера",
            "выключи через",
        ],
    );
    if wants_restart || wants_shutdown {
        let minutes = parse_duration_minutes(&text).unwrap_or(0);
        let action = if wants_restart {
            PowerAction::Restart
        } else {
            PowerAction::Shutdown
        };
        return VoiceCommand::Power { action, minutes };
    }

    // Timers.
    if has_any(&text, &["таймер", "таймеры"]) {
        if has_any(&text, &["отмени", "убери", "стоп", "сбрось", "удали"]) {
            return VoiceCommand::CancelTimer { all: text.contains("все") };
        }
        if has_any(&text, &["сколько осталось", "остаток", "какие таймеры", "покажи таймеры", "список таймеров"]) {
            return VoiceCommand::ListTimers;
        }
        if let Some(minutes) = parse_duration_minutes(&text) {
            let label = text
                .split_once(" для ")
                .map(|(_, rest)| rest.trim().to_string())
                .filter(|rest| !rest.is_empty());
            return VoiceCommand::StartTimer { minutes, label };
        }
        return VoiceCommand::ListTimers;
    }
    if has_any(&text, &["сколько осталось"]) {
        return VoiceCommand::ListTimers;
    }

    // Weather.
    if has_any(&text, &["погода", "погоду", "прогноз"]) {
        return VoiceCommand::Weather { city: extract_city(&text) };
    }

    // Time and date.
    if has_any(&text, &["который час", "сколько времени", "время", "часы"]) {
        return VoiceCommand::Time;
    }
    if has_any(&text, &["какое число", "какая дата", "какое сегодня число", "дата"]) {
        return VoiceCommand::Date;
    }
    if has_any(&text, &["день недели", "какой день"]) {
        return VoiceCommand::Weekday;
    }

    // Lock screen.
    if has_any(&text, &["заблокируй", "блокировка экрана", "заблокируй экран"]) {
        return VoiceCommand::LockScreen;
    }

    // Media.
    if has_any(&text, &["следующий трек", "следующая песня", "переключи трек", "следующую"]) {
        return VoiceCommand::Media { action: MediaAction::Next };
    }
    if has_any(&text, &["предыдущий трек", "предыдущая песня", "предыдущую"]) {
        return VoiceCommand::Media { action: MediaAction::Previous };
    }
    if has_any(&text, &["пауза", "паузу", "останови музыку", "плей", "продолжи", "играй"]) {
        return VoiceCommand::Media { action: MediaAction::PlayPause };
    }

    // Volume.
    if has_any(&text, &["выключи звук", "без звука", "мьют", "замолчи"]) {
        return VoiceCommand::Volume { action: VolumeAction::Mute };
    }
    if has_any(&text, &["громче", "прибавь звук", "увеличь громкость", "погромче"]) {
        return VoiceCommand::Volume { action: VolumeAction::Up };
    }
    if has_any(&text, &["тише", "уменьши громкость", "убавь звук", "потише"]) {
        return VoiceCommand::Volume { action: VolumeAction::Down };
    }

    // Opening things.
    if has_any(&text, &["виджет"]) {
        return VoiceCommand::OpenApp { app: AppTarget::Widgets };
    }
    if has_any(&text, &["панель", "настройки приложения", "mengji", "менджи"]) {
        return VoiceCommand::OpenApp { app: AppTarget::Settings };
    }
    if has_any(&text, &["ютуб", "youtube"]) {
        return VoiceCommand::OpenSite { url: "https://www.youtube.com".into(), name: "YouTube".into() };
    }
    if has_any(&text, &["гитхаб", "github"]) {
        return VoiceCommand::OpenSite { url: "https://github.com".into(), name: "GitHub".into() };
    }
    if has_any(&text, &["яндекс"]) {
        return VoiceCommand::OpenSite { url: "https://ya.ru".into(), name: "Яндекс".into() };
    }
    if has_any(&text, &["гугл", "google"]) {
        return VoiceCommand::OpenSite { url: "https://www.google.com".into(), name: "Google".into() };
    }
    if has_any(&text, &["вконтакте", "вк "]) || text.ends_with("вк") {
        return VoiceCommand::OpenSite { url: "https://vk.com".into(), name: "ВКонтакте".into() };
    }
    if has_any(&text, &["телеграм", "telegram"]) {
        return VoiceCommand::OpenSite { url: "https://web.telegram.org".into(), name: "Telegram".into() };
    }
    if has_any(&text, &["открой", "запусти", "включи", "открыть"]) {
        if has_any(&text, &["проводник", "папку", "файлы", "мой компьютер"]) {
            return VoiceCommand::OpenApp { app: AppTarget::Explorer };
        }
        if has_any(&text, &["блокнот", "notepad"]) {
            return VoiceCommand::OpenApp { app: AppTarget::Notepad };
        }
        if has_any(&text, &["калькулятор", "calc"]) {
            return VoiceCommand::OpenApp { app: AppTarget::Calculator };
        }
        if has_any(&text, &["браузер", "браузер"]) {
            return VoiceCommand::OpenBrowser;
        }
        return VoiceCommand::OpenBrowser;
    }
    if has_any(&text, &["браузер"]) {
        return VoiceCommand::OpenBrowser;
    }

    if has_any(&text, &["что ты умеешь", "помощь", "команды", "справка"]) {
        return VoiceCommand::Help;
    }

    VoiceCommand::Unknown
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_text() {
        assert_eq!(normalize("Бубу, ёлка!  ПРИВЕТ"), "бубу елка привет");
    }

    #[test]
    fn strips_wake_words() {
        let words = vec!["бубу".to_string(), "эй бубу".to_string(), "дуд".to_string()];
        assert_eq!(strip_wake_word("Бубу, покажи время", &words).as_deref(), Some("покажи время"));
        assert_eq!(strip_wake_word("Эй Бубу поставь таймер", &words).as_deref(), Some("поставь таймер"));
        assert_eq!(strip_wake_word("Дуд сколько времени", &words).as_deref(), Some("сколько времени"));
        assert_eq!(strip_wake_word("просто текст", &words), None);
        assert_eq!(strip_wake_word("Бубу", &words).as_deref(), Some(""));
    }

    #[test]
    fn parses_numbers() {
        assert_eq!(parse_number_words(&["двадцать", "пять"]), Some(25));
        assert_eq!(parse_number_words(&["сорок"]), Some(40));
        assert_eq!(parse_number_words(&["сто", "десять"]), Some(110));
        assert_eq!(parse_number_words(&["привет"]), None);
    }

    #[test]
    fn parses_durations() {
        assert_eq!(parse_duration_minutes("таймер на 15 минут"), Some(15));
        assert_eq!(parse_duration_minutes("через двадцать пять минут"), Some(25));
        assert_eq!(parse_duration_minutes("на 2 часа"), Some(120));
        assert_eq!(parse_duration_minutes("через полчаса"), Some(30));
        assert_eq!(parse_duration_minutes("на час"), Some(60));
        assert_eq!(parse_duration_minutes("через 1 час 30 минут"), Some(60));
        assert_eq!(parse_duration_minutes("без времени"), None);
    }

    #[test]
    fn parses_time_and_date() {
        assert_eq!(parse_command("сколько времени"), VoiceCommand::Time);
        assert_eq!(parse_command("который час"), VoiceCommand::Time);
        assert_eq!(parse_command("какое сегодня число"), VoiceCommand::Date);
        assert_eq!(parse_command("какой день недели"), VoiceCommand::Weekday);
    }

    #[test]
    fn parses_timers() {
        assert_eq!(
            parse_command("поставь таймер на 10 минут"),
            VoiceCommand::StartTimer { minutes: 10, label: None }
        );
        assert_eq!(
            parse_command("таймер на 5 минут для чая"),
            VoiceCommand::StartTimer { minutes: 5, label: Some("чая".into()) }
        );
        assert_eq!(parse_command("отмени таймер"), VoiceCommand::CancelTimer { all: false });
        assert_eq!(parse_command("отмени все таймеры"), VoiceCommand::CancelTimer { all: true });
        assert_eq!(parse_command("сколько осталось"), VoiceCommand::ListTimers);
    }

    #[test]
    fn parses_power() {
        assert_eq!(
            parse_command("выключи компьютер через 30 минут"),
            VoiceCommand::Power { action: PowerAction::Shutdown, minutes: 30 }
        );
        assert_eq!(
            parse_command("перезагрузи через 10 минут"),
            VoiceCommand::Power { action: PowerAction::Restart, minutes: 10 }
        );
        assert_eq!(parse_command("отмени выключение"), VoiceCommand::CancelPower);
    }

    #[test]
    fn parses_opening() {
        assert_eq!(parse_command("открой ютуб"), VoiceCommand::OpenSite { url: "https://www.youtube.com".into(), name: "YouTube".into() });
        assert_eq!(parse_command("запусти блокнот"), VoiceCommand::OpenApp { app: AppTarget::Notepad });
        assert_eq!(parse_command("открой браузер"), VoiceCommand::OpenBrowser);
        assert_eq!(parse_command("открой проводник"), VoiceCommand::OpenApp { app: AppTarget::Explorer });
    }

    #[test]
    fn parses_system() {
        assert_eq!(parse_command("сделай громче"), VoiceCommand::Volume { action: VolumeAction::Up });
        assert_eq!(parse_command("поставь на паузу"), VoiceCommand::Media { action: MediaAction::PlayPause });
        assert_eq!(parse_command("заблокируй экран"), VoiceCommand::LockScreen);
    }

    #[test]
    fn parses_weather_city() {
        assert_eq!(parse_command("какая погода"), VoiceCommand::Weather { city: None });
        assert_eq!(parse_command("погода в Москве"), VoiceCommand::Weather { city: Some("москве".into()) });
    }

    #[test]
    fn unknown_text() {
        assert_eq!(parse_command("абракадабра"), VoiceCommand::Unknown);
    }
}
