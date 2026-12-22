import './dashboard.css';
import './weatherDetail.css';
import {
  errorMessage,
  invoke,
  listenEvent,
  type MengjiState,
  type WeatherCache,
} from './mengjiApi';
import { citySubtitle, fetchWeather, isWeatherStale } from './weather';
import {
  weatherDailyHtml,
  weatherDetailsHtml,
  weatherHeroHtml,
  weatherHourlyHtml,
} from './weatherView';
import { formatUpdatedAt } from './weatherCodes';

const cityEl = document.getElementById('detail-city')!;
const subEl = document.getElementById('detail-sub')!;
const statusEl = document.getElementById('detail-status')!;
const contentEl = document.getElementById('detail-content')!;
const refreshBtn = document.getElementById('detail-refresh-btn') as HTMLButtonElement;

let current: WeatherCache | null = null;
let busy = false;

function setStatus(message: string, tone?: 'info' | 'error'): void {
  statusEl.textContent = message;
  if (tone) statusEl.dataset.tone = tone;
  else delete statusEl.dataset.tone;
}

function render(): void {
  refreshBtn.disabled = busy || !current;
  refreshBtn.textContent = busy ? 'Обновляем…' : '🔄 Обновить';

  if (!current) {
    cityEl.textContent = 'Погода';
    subEl.textContent = 'Прогноз пока не выбран';
    contentEl.innerHTML = `
      <article class="card detail-empty">
        <div class="empty-illustration" aria-hidden="true">🌤️</div>
        <h2>Нет данных о погоде</h2>
        <p class="hint">Откройте панель Mengji × YIERBUBU, перейдите в раздел «Погода» и выберите город. Прогноз сразу появится в этом окне.</p>
      </article>`;
    return;
  }

  const weather = current;
  cityEl.textContent = weather.city.name;
  const region = citySubtitle(weather.city);
  const updated = weather.fetchedAt ? `обновлено ${formatUpdatedAt(weather.fetchedAt)}` : '';
  subEl.textContent = [region, updated].filter(Boolean).join(' · ');

  const stale = isWeatherStale(weather)
    ? '<div class="stale-note">⏳ Данным прогноза больше 15 минут — нажмите «Обновить», чтобы получить свежие показатели.</div>'
    : '';

  contentEl.innerHTML = `
    ${stale}
    ${weatherHeroHtml(weather)}
    ${weatherDetailsHtml(weather)}
    <article class="card">
      <div class="card-head">
        <h3>Почасовой прогноз</h3>
        <span class="muted">Ближайшие 24 часа</span>
      </div>
      <div class="hourly-wrap">${weatherHourlyHtml(weather)}</div>
    </article>
    <article class="card">
      <div class="card-head">
        <h3>Прогноз на 5 дней</h3>
        <span class="muted">Максимум / минимум</span>
      </div>
      ${weatherDailyHtml(weather)}
    </article>`;
}

async function load(): Promise<void> {
  try {
    current = await invoke<WeatherCache | null>('get_weather_state');
    render();
  } catch (error) {
    console.error('failed to load cached weather', error);
    setStatus(errorMessage(error, 'Не удалось загрузить сохранённый прогноз.'), 'error');
  }
}

async function refresh(): Promise<void> {
  if (busy || !current) return;
  busy = true;
  render();
  setStatus('Обновляем прогноз…', 'info');
  try {
    const fresh = await fetchWeather(current.city);
    const next = await invoke<MengjiState>('save_weather_state', { weather: fresh });
    current = next.weather ?? fresh;
    setStatus('');
    render();
  } catch (error) {
    console.error('failed to refresh weather', error);
    setStatus(
      `Не удалось обновить прогноз: ${errorMessage(error, 'проверьте подключение к интернету')}`,
      'error',
    );
  } finally {
    busy = false;
    render();
  }
}

refreshBtn.addEventListener('click', () => {
  void refresh();
});

void listenEvent<WeatherCache>('weather-updated', (weather) => {
  current = weather;
  setStatus('');
  render();
});

window.addEventListener('focus', () => {
  if (!busy) void load();
});

void load();
