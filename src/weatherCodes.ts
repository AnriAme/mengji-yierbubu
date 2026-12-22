export type WeatherTone = 'sun' | 'cloud' | 'rain' | 'snow' | 'storm' | 'fog';

export interface WeatherInfo {
  label: string;
  icon: string;
  tone: WeatherTone;
}

/** WMO weather interpretation codes used by Open-Meteo. */
export function weatherInfo(code: number, isDay = true): WeatherInfo {
  if (code === 0) {
    return { label: 'Ясно', icon: isDay ? '☀️' : '🌙', tone: 'sun' };
  }
  if (code === 1) {
    return { label: 'Преимущественно ясно', icon: isDay ? '🌤️' : '🌙', tone: 'sun' };
  }
  if (code === 2) {
    return { label: 'Переменная облачность', icon: '⛅', tone: 'cloud' };
  }
  if (code === 3) {
    return { label: 'Пасмурно', icon: '☁️', tone: 'cloud' };
  }
  if (code === 45 || code === 48) {
    return { label: code === 48 ? 'Изморозь и туман' : 'Туман', icon: '🌫️', tone: 'fog' };
  }
  if (code >= 51 && code <= 57) {
    return { label: 'Морось', icon: '🌦️', tone: 'rain' };
  }
  if (code >= 61 && code <= 67) {
    const heavy = code === 65 || code === 67;
    return { label: heavy ? 'Сильный дождь' : 'Дождь', icon: '🌧️', tone: 'rain' };
  }
  if (code >= 71 && code <= 77) {
    const heavy = code === 75 || code === 77;
    return { label: heavy ? 'Сильный снег' : 'Снег', icon: '❄️', tone: 'snow' };
  }
  if (code >= 80 && code <= 82) {
    return { label: code === 82 ? 'Сильный ливень' : 'Ливень', icon: '🌦️', tone: 'rain' };
  }
  if (code === 85 || code === 86) {
    return { label: 'Снегопад', icon: '🌨️', tone: 'snow' };
  }
  if (code >= 95) {
    return { label: code >= 96 ? 'Гроза с градом' : 'Гроза', icon: '⛈️', tone: 'storm' };
  }
  return { label: 'Облачно', icon: '☁️', tone: 'cloud' };
}

export function formatTemperature(value: number): string {
  const rounded = Math.round(value);
  return `${rounded > 0 ? '+' : ''}${rounded}°`;
}

export function formatTemperatureValue(value: number): string {
  const rounded = Math.round(value);
  return `${rounded > 0 ? '+' : ''}${rounded}`;
}

function parseIsoDate(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

export function dayLabel(date: string, index = -1): string {
  if (index === 0) return 'Сегодня';
  if (index === 1) return 'Завтра';
  try {
    return new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' })
      .format(parseIsoDate(date))
      .replace('.', '');
  } catch {
    return date;
  }
}

export function dayNumber(date: string): string {
  try {
    return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })
      .format(parseIsoDate(date))
      .replace('.', '');
  } catch {
    return date;
  }
}

export function hourLabel(isoTime: string): string {
  return isoTime.slice(11, 16);
}

export function formatUpdatedAt(timestamp: number): string {
  if (!timestamp) return '';
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp));
}

export function weatherGradient(tone: WeatherTone, isDay = true): string {
  switch (tone) {
    case 'sun':
      return isDay
        ? 'linear-gradient(135deg, #4f8ef7 0%, #7db8ff 55%, #ffd28a 130%)'
        : 'linear-gradient(135deg, #26315e 0%, #45549a 60%, #8b7bd8 130%)';
    case 'cloud':
      return 'linear-gradient(135deg, #5f7fb8 0%, #8fa9d4 60%, #c3d2ea 130%)';
    case 'rain':
      return 'linear-gradient(135deg, #3d5a8a 0%, #5f7fae 60%, #93aecb 130%)';
    case 'snow':
      return 'linear-gradient(135deg, #6c8bbd 0%, #9dbbdc 60%, #dbe9f7 130%)';
    case 'storm':
      return 'linear-gradient(135deg, #353a5e 0%, #565b8f 65%, #8a86bd 130%)';
    case 'fog':
      return 'linear-gradient(135deg, #77839a 0%, #a2adbf 65%, #d5dbe4 130%)';
  }
}
