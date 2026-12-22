import type { WeatherCache } from './mengjiApi';
import { citySubtitle } from './weather';
import {
  dayLabel,
  dayNumber,
  formatTemperature,
  formatUpdatedAt,
  hourLabel,
  weatherGradient,
  weatherInfo,
} from './weatherCodes';

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

function hourIsDay(time: string): boolean {
  const hour = Number(time.slice(11, 13));
  return !Number.isFinite(hour) || (hour >= 6 && hour < 21);
}

function windLabel(speed: number): string {
  return `${speed >= 10 ? Math.round(speed) : speed.toFixed(1)} км/ч`;
}

function probability(value: number | null | undefined): string {
  return typeof value === 'number' && value > 0 ? `💧 ${Math.round(value)}%` : '';
}

export function weatherHeroHtml(weather: WeatherCache, compact = false): string {
  const info = weatherInfo(weather.current.weatherCode, weather.current.isDay);
  const region = citySubtitle(weather.city);
  const updated = weather.fetchedAt ? formatUpdatedAt(weather.fetchedAt) : '';
  return `
    <div class="weather-hero${compact ? ' is-compact' : ''}" style="background:${weatherGradient(info.tone, weather.current.isDay)}">
      <div class="weather-hero-top">
        <div>
          <div class="weather-city">${esc(weather.city.name)}</div>
          ${region && !compact ? `<div class="weather-region">${esc(region)}</div>` : ''}
        </div>
        ${updated && !compact ? `<span class="weather-updated">Обновлено ${esc(updated)}</span>` : ''}
      </div>
      <div class="weather-main">
        <span class="weather-icon" aria-hidden="true">${info.icon}</span>
        <div>
          <div class="weather-temp">${formatTemperature(weather.current.temperature)}</div>
          <div class="weather-desc">${esc(info.label)}</div>
        </div>
      </div>
      <div class="weather-metrics">
        <div><span>Ощущается</span><strong>${formatTemperature(weather.current.apparentTemperature)}</strong></div>
        <div><span>Влажность</span><strong>${Math.round(weather.current.humidity)}%</strong></div>
        <div><span>Ветер</span><strong>${esc(windLabel(weather.current.windSpeed))}</strong></div>
        <div><span>Осадки</span><strong>${weather.current.precipitation.toFixed(1)} мм</strong></div>
      </div>
    </div>`;
}

export function weatherHourlyHtml(weather: WeatherCache): string {
  if (weather.hourly.length === 0) {
    return '<p class="empty-note">Почасовой прогноз пока недоступен.</p>';
  }
  const items = weather.hourly
    .map((hour) => {
      const info = weatherInfo(hour.weatherCode, hourIsDay(hour.time));
      const rain = probability(hour.precipitationProbability);
      return `
        <div class="hour-item">
          <span class="hour-time">${esc(hourLabel(hour.time))}</span>
          <span class="hour-icon" title="${esc(info.label)}">${info.icon}</span>
          <strong class="hour-temp">${formatTemperature(hour.temperature)}</strong>
          <span class="hour-rain">${rain || '&nbsp;'}</span>
        </div>`;
    })
    .join('');
  return `<div class="hourly-strip" role="list" aria-label="Почасовой прогноз на 24 часа">${items}</div>`;
}

export function weatherDailyHtml(weather: WeatherCache): string {
  if (weather.daily.length === 0) {
    return '<p class="empty-note">Прогноз по дням пока недоступен.</p>';
  }
  const items = weather.daily
    .map((day, index) => {
      const info = weatherInfo(day.weatherCode, true);
      const rain = probability(day.precipitationProbability);
      return `
        <div class="day-item">
          <div class="day-name">
            <strong>${esc(dayLabel(day.date, index))}</strong>
            <span>${esc(dayNumber(day.date))}</span>
          </div>
          <span class="day-icon" title="${esc(info.label)}">${info.icon}</span>
          <span class="day-desc">${esc(info.label)}</span>
          <span class="day-rain">${rain}</span>
          <span class="day-temp"><strong>${formatTemperature(day.tempMax)}</strong><i>/</i>${formatTemperature(day.tempMin)}</span>
        </div>`;
    })
    .join('');
  return `<div class="daily-list" role="list" aria-label="Прогноз на пять дней">${items}</div>`;
}

export function weatherDetailsHtml(weather: WeatherCache): string {
  return `
    <div class="weather-details-grid">
      <div class="mini-fact"><span>💧 Влажность</span><strong>${Math.round(weather.current.humidity)}%</strong></div>
      <div class="mini-fact"><span>💨 Ветер</span><strong>${esc(windLabel(weather.current.windSpeed))}</strong></div>
      <div class="mini-fact"><span>🌡️ Ощущается</span><strong>${formatTemperature(weather.current.apparentTemperature)}</strong></div>
      <div class="mini-fact"><span>☔ Осадки</span><strong>${weather.current.precipitation.toFixed(1)} мм</strong></div>
      <div class="mini-fact"><span>🌍 Часовой пояс</span><strong>${esc(weather.timezone ?? 'авто')}</strong></div>
      <div class="mini-fact"><span>🕒 Обновлено</span><strong>${esc(weather.fetchedAt ? formatUpdatedAt(weather.fetchedAt) : '—')}</strong></div>
    </div>`;
}
