import './dashboard.css';
import type { PetPreferences } from './desktopApi';
import { initSettingsPanel } from './settingsPanel';
import { initVoiceView } from './voiceView';
import {
  errorMessage,
  invoke,
  listenEvent,
  type CityInfo,
  type CustomPetDto,
  type MengjiState,
  type PetDto,
  type PetId,
  type ShopItem,
  type WeatherCache,
  type WorkTask,
} from './mengjiApi';
import { citySubtitle, fetchWeather, isWeatherStale, searchCities } from './weather';
import {
  weatherDailyHtml,
  weatherHeroHtml,
  weatherHourlyHtml,
} from './weatherView';
import { weatherInfo } from './weatherCodes';

type ViewId = 'overview' | 'weather' | 'work' | 'shop' | 'pets' | 'voice' | 'settings' | 'about';

interface ViewMeta {
  title: string;
  subtitle: string;
}

const VIEW_META: Record<ViewId, ViewMeta> = {
  overview: { title: 'Обзор', subtitle: 'Всё самое важное о питомце и вашем дне' },
  weather: { title: 'Погода', subtitle: 'Прогноз от Open-Meteo для выбранного города' },
  work: { title: 'Работа и задачи', subtitle: 'Таймеры, награды и история выполненных задач' },
  shop: { title: 'Магазин', subtitle: 'Лакомства и лекарства за монеты' },
  pets: { title: 'Достижения и питомцы', subtitle: 'Развитие питомцев, награды и галерея' },
  voice: { title: 'Голос и виджеты', subtitle: 'Голосовые команды, таймеры и виджеты на рабочем столе' },
  settings: { title: 'Настройки', subtitle: 'Внешний вид и поведение настольного питомца' },
  about: { title: 'О программе', subtitle: 'Сведения о сборке и управление прогрессом' },
};

interface AchievementMeta {
  id: string;
  icon: string;
  name: string;
  description: string;
  reward: number;
}

const ACHIEVEMENTS: AchievementMeta[] = [
  { id: 'first_task', icon: '🎯', name: 'Первая задача', description: 'Завершите первую рабочую задачу', reward: 20 },
  { id: 'five_tasks', icon: '🖐️', name: 'Пять задач', description: 'Завершите 5 рабочих задач', reward: 60 },
  { id: 'hour_worker', icon: '⏱️', name: 'Час работы', description: 'Наработайте 60 минут в задачах', reward: 30 },
  { id: 'three_hours', icon: '🏆', name: 'Три часа труда', description: 'Наработайте 180 минут в задачах', reward: 70 },
  { id: 'well_fed', icon: '🍜', name: 'Сытный обед', description: 'Покормите питомца из магазина', reward: 15 },
  { id: 'caregiver', icon: '💊', name: 'Заботливый друг', description: 'Используйте бинт, лекарство или аптечку', reward: 20 },
  { id: 'level_two', icon: '⭐', name: 'Новая ступень', description: 'Поднимите питомца до 2 уровня', reward: 40 },
  { id: 'weather_city', icon: '🌤️', name: 'Синоптик', description: 'Сохраните прогноз для любого города', reward: 15 },
  { id: 'collector', icon: '🖼️', name: 'Коллекционер', description: 'Добавьте своего питомца в галерею', reward: 25 },
];

const SHOP_GROUPS: Array<{ category: ShopItem['category']; title: string; icon: string }> = [
  { category: 'food', title: 'Еда', icon: '🍽️' },
  { category: 'drink', title: 'Напитки', icon: '🥤' },
  { category: 'medicine', title: 'Аптечка', icon: '🩺' },
];

const PET_NAMES: Record<PetId, string> = { yier: 'Иэр', bubu: 'Бубу' };
const PET_CHARACTERS: Record<PetId, PetPreferences['character']> = { yier: '一二', bubu: '布布' };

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

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Не найден элемент #${id}`);
  return element as T;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function petImage(id: PetId): string {
  return `pets/pet_${id}.jpg`;
}

function petHappyImage(id: PetId): string {
  return `pets/pet_${id}_happy.gif`;
}

function activePetOf(state: MengjiState | null): PetDto | null {
  if (!state || state.pets.length === 0) return null;
  return state.pets.find((pet) => pet.id === state.activePet) ?? state.pets[0];
}

function formatWorkDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest} мин`;
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`;
}

function formatMoment(timestamp: number | null | undefined): string {
  if (!timestamp) return '—';
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '—';
  }
}

function greetingByHour(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Доброе утро!';
  if (hour >= 12 && hour < 18) return 'Добрый день!';
  if (hour >= 18 && hour < 23) return 'Добрый вечер!';
  return 'Доброй ночи!';
}

function taskTiming(task: WorkTask): { remaining: number; ready: boolean; percent: number; label: string } {
  const total = Math.max(1, task.minutes * 60_000);
  const remaining = Math.max(0, task.endsAt - Date.now());
  const elapsed = Math.max(0, Math.min(total, total - remaining));
  const percent = Math.min(100, Math.round((elapsed / total) * 100));
  if (remaining <= 0) {
    return { remaining: 0, ready: true, percent: 100, label: 'Таймер завершён' };
  }
  const totalSeconds = Math.ceil(remaining / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    remaining,
    ready: false,
    percent,
    label: hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`,
  };
}

function vitalsRowsHtml(pet: PetDto): string {
  const row = (label: string, icon: string, value: number, cls: string, text?: string): string => `
    <div class="vital-row">
      <span class="vital-label"><span aria-hidden="true">${icon}</span>${label}</span>
      <div class="bar"><span class="bar-fill ${cls}" style="width:${clampPercent(value)}%"></span></div>
      <span class="vital-value">${text ?? `${clampPercent(value)}%`}</span>
    </div>`;
  const expPercent = pet.expToNext > 0 ? (pet.exp / pet.expToNext) * 100 : 0;
  return [
    row('Настроение', '😊', pet.mood, 'mood'),
    row('Сытость', '🍖', pet.satiety, 'satiety'),
    row('Здоровье', '❤️', pet.health, 'health'),
    row('Опыт', '✨', expPercent, 'exp', `${pet.exp}/${pet.expToNext}`),
  ].join('');
}

function noActiveTaskHtml(): string {
  return '<p class="empty-note">Сейчас нет активной задачи. Самое время начать новую!</p>';
}

function taskProgressHtml(task: WorkTask): string {
  const timing = taskTiming(task);
  return `
    <div class="task-progress">
      <div class="bar bar-thick"><span class="bar-fill exp" data-task-progress style="width:${timing.percent}%"></span></div>
      <div class="task-progress-meta">
        <span data-task-countdown>${esc(timing.label)}</span>
        <span data-task-state>${timing.ready ? 'Можно забрать награду' : `Длительность: ${task.minutes} мин`}</span>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// App state
// ---------------------------------------------------------------------------

let state: MengjiState | null = null;
let activeView: ViewId = 'overview';
let weatherBusy = false;
const customImages = new Map<string, string>();
let searchDebounce: number | undefined;
let searchSeq = 0;

const pageTitle = byId<HTMLHeadingElement>('page-title');
const pageSubtitle = byId<HTMLParagraphElement>('page-subtitle');
const viewsScroller = document.querySelector<HTMLElement>('.views')!;
const navButtons = [...document.querySelectorAll<HTMLButtonElement>('.nav-item[data-view]')];
const viewPanels = [...document.querySelectorAll<HTMLElement>('[data-view-panel]')];
const toastContainer = byId<HTMLDivElement>('toast-container');

function showToast(text: string, tone: 'ok' | 'error' | 'info' = 'ok'): void {
  const toast = document.createElement('div');
  toast.className = `toast toast-${tone}`;
  toast.textContent = text;
  toastContainer.append(toast);
  window.setTimeout(() => {
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 260);
  }, 3600);
}

function switchView(view: ViewId): void {
  activeView = view;
  const meta = VIEW_META[view];
  pageTitle.textContent = meta.title;
  pageSubtitle.textContent = meta.subtitle;
  for (const button of navButtons) {
    button.classList.toggle('is-active', button.dataset.view === view);
  }
  for (const panel of viewPanels) {
    panel.classList.toggle('is-active', panel.dataset.viewPanel === view);
  }
  if (viewsScroller) viewsScroller.scrollTop = 0;
}

function syncSettingsCharacter(): void {
  if (!state) return;
  const radio = document.querySelector<HTMLInputElement>(
    `#pet-settings-form input[name="character"][value="${PET_CHARACTERS[state.activePet]}"]`,
  );
  if (radio) radio.checked = true;
}

function applyState(next: MengjiState): void {
  state = next;
  syncSettingsCharacter();
  renderOverview();
  renderWeather();
  renderTasks();
  renderShop();
  renderPets();
  renderAbout();
}

async function refreshState(): Promise<void> {
  try {
    const next = await invoke<MengjiState>('get_mengji_state');
    applyState(next);
  } catch (error) {
    console.error('failed to load Mengji state', error);
    showToast(errorMessage(error, 'Не удалось загрузить данные приложения'), 'error');
  }
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

function renderOverview(): void {
  if (!state) return;
  const pet = activePetOf(state);
  if (!pet) return;

  const greeting = greetingByHour();
  byId<HTMLHeadingElement>('overview-greeting').textContent = greeting;
  byId<HTMLParagraphElement>('overview-sub').textContent =
    `${pet.name} уже ждёт вас за работой: уровень ${pet.level}, настроение ${clampPercent(pet.mood)}%, сытость ${clampPercent(pet.satiety)}%.`;

  byId<HTMLImageElement>('overview-pet-gif').src = petHappyImage(pet.id);
  byId<HTMLSpanElement>('overview-pet-badge').textContent = `${pet.name} · Ур. ${pet.level}`;
  byId<HTMLSpanElement>('overview-pet-name').textContent = `${pet.name} (${pet.character})`;
  byId<HTMLDivElement>('overview-vitals').innerHTML = vitalsRowsHtml(pet);

  byId<HTMLElement>('top-coins').textContent = String(state.coins);
  byId<HTMLSpanElement>('top-pet').textContent = `🐰 ${pet.name} · Ур. ${pet.level}`;
  byId<HTMLElement>('stat-coins').textContent = String(state.coins);
  byId<HTMLElement>('stat-tasks').textContent = String(state.stats.tasksCompleted);
  byId<HTMLElement>('stat-work').textContent = formatWorkDuration(state.stats.totalWorkMinutes);
  byId<HTMLElement>('stat-level').textContent = String(pet.level);

  const sidebarImg = byId<HTMLImageElement>('sidebar-pet-img');
  sidebarImg.src = petImage(pet.id);
  byId<HTMLElement>('sidebar-pet-name').textContent = pet.name;
  byId<HTMLElement>('sidebar-pet-level').textContent = `Уровень ${pet.level}`;
  byId<HTMLElement>('sidebar-version').textContent = `Версия ${state.appVersion}`;

  const overviewWeather = byId<HTMLDivElement>('overview-weather');
  if (state.weather) {
    overviewWeather.innerHTML = weatherHeroHtml(state.weather, true);
  } else {
    overviewWeather.innerHTML = `
      <div class="overview-weather-empty">
        <span aria-hidden="true">🌤️</span>
        <p>Прогноз пока не выбран. Откройте раздел «Погода» и найдите свой город.</p>
      </div>`;
  }

  const overviewTask = byId<HTMLDivElement>('overview-task');
  if (state.activeTask) {
    const task = state.activeTask;
    overviewTask.innerHTML = `
      <div class="overview-task">
        <div class="overview-task-top">
          <strong>${esc(task.title)}</strong>
          <span class="badge">${task.minutes} мин</span>
        </div>
        ${taskProgressHtml(task)}
        <div class="overview-task-reward">Награда: ${task.rewardCoins} 🪙 и ${task.rewardExp} опыта</div>
      </div>`;
  } else {
    overviewTask.innerHTML = noActiveTaskHtml();
  }

  const unlocked = ACHIEVEMENTS.filter((item) => typeof state?.unlocked[item.id] === 'number')
    .sort((a, b) => (state!.unlocked[b.id] ?? 0) - (state!.unlocked[a.id] ?? 0))
    .slice(0, 3);
  const overviewAchievements = byId<HTMLDivElement>('overview-achievements');
  if (unlocked.length === 0) {
    overviewAchievements.innerHTML =
      '<p class="empty-note">Достижения появятся, когда вы начнёте выполнять задачи и заботиться о питомце.</p>';
  } else {
    overviewAchievements.innerHTML = `<div class="recent-achievements">${unlocked
      .map(
        (item) => `
          <div class="achievement is-unlocked">
            <span class="ach-ico" aria-hidden="true">${item.icon}</span>
            <div class="ach-body">
              <span class="ach-name">${esc(item.name)}</span>
              <span class="ach-desc">Получено ${esc(formatMoment(state?.unlocked[item.id]))}</span>
            </div>
          </div>`,
      )
      .join('')}</div>`;
  }
}

// ---------------------------------------------------------------------------
// Weather
// ---------------------------------------------------------------------------

const weatherCityInput = byId<HTMLInputElement>('weather-city-input');
const weatherSearchBtn = byId<HTMLButtonElement>('weather-search-btn');
const weatherResultsEl = byId<HTMLDivElement>('weather-results');
const weatherStatusEl = byId<HTMLParagraphElement>('weather-status');
const weatherContentEl = byId<HTMLDivElement>('weather-content');
const weatherRefreshBtn = byId<HTMLButtonElement>('weather-refresh-btn');
const weatherDetailBtn = byId<HTMLButtonElement>('weather-detail-btn');

function setWeatherStatus(message: string, tone?: 'info' | 'error'): void {
  weatherStatusEl.textContent = message;
  if (tone) weatherStatusEl.dataset.tone = tone;
  else delete weatherStatusEl.dataset.tone;
}

function updateWeatherControls(): void {
  const hasWeather = Boolean(state?.weather);
  weatherSearchBtn.disabled = weatherBusy;
  weatherRefreshBtn.disabled = weatherBusy || !hasWeather;
  weatherDetailBtn.disabled = !hasWeather;
}

function renderWeather(): void {
  updateWeatherControls();
  if (!state) return;
  const weather = state.weather;
  if (!weather) {
    weatherContentEl.innerHTML = `
      <article class="card empty-weather">
        <div class="empty-illustration" aria-hidden="true">🌤️</div>
        <h3>Прогноз пока не выбран</h3>
        <p class="hint">Введите название города в поле выше и выберите подходящий вариант. Мы загрузим текущую погоду, почасовой прогноз на 24 часа и прогноз на 5 дней.</p>
      </article>`;
    return;
  }
  const info = weatherInfo(weather.current.weatherCode, weather.current.isDay);
  const stale = isWeatherStale(weather)
    ? '<div class="stale-note">⏳ Данным прогноза больше 15 минут — нажмите «Обновить», чтобы получить свежие показатели.</div>'
    : '';
  weatherContentEl.innerHTML = `
    <div class="weather-layout">
      ${stale}
      ${weatherHeroHtml(weather)}
      <article class="card">
        <div class="card-head">
          <h3>Ближайшие 24 часа</h3>
          <span class="muted">Сейчас: ${esc(info.label.toLowerCase())}</span>
        </div>
        <div class="hourly-wrap">${weatherHourlyHtml(weather)}</div>
      </article>
      <article class="card">
        <div class="card-head">
          <h3>Прогноз на 5 дней</h3>
          <span class="muted">Максимум / минимум</span>
        </div>
        ${weatherDailyHtml(weather)}
      </article>
    </div>`;
}

function hideWeatherResults(): void {
  weatherResultsEl.hidden = true;
  weatherResultsEl.innerHTML = '';
}

function renderCityResults(cities: CityInfo[], query: string): void {
  weatherResultsEl.innerHTML = '';
  if (cities.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'city-empty';
    empty.textContent = `Город «${query}» не найден. Попробуйте изменить запрос.`;
    weatherResultsEl.append(empty);
    weatherResultsEl.hidden = false;
    return;
  }
  for (const city of cities) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'city-result';
    button.setAttribute('role', 'option');
    const name = document.createElement('strong');
    name.textContent = city.name;
    const region = document.createElement('small');
    region.textContent = citySubtitle(city) || 'Координаты доступны';
    button.append(name, region);
    button.addEventListener('click', () => {
      hideWeatherResults();
      weatherCityInput.value = city.name;
      void loadWeather(city);
    });
    weatherResultsEl.append(button);
  }
  weatherResultsEl.hidden = false;
}

async function runCitySearch(): Promise<void> {
  const query = weatherCityInput.value.trim();
  if (query.length < 2) {
    hideWeatherResults();
    if (query.length === 1) setWeatherStatus('Введите хотя бы две буквы названия города.', 'info');
    else setWeatherStatus('');
    return;
  }
  const seq = ++searchSeq;
  setWeatherStatus('Ищем город…', 'info');
  try {
    const cities = await searchCities(query);
    if (seq !== searchSeq) return;
    renderCityResults(cities, query);
    setWeatherStatus(cities.length > 0 ? 'Выберите город из списка.' : '', cities.length === 0 ? undefined : 'info');
  } catch (error) {
    if (seq !== searchSeq) return;
    console.error('failed to search cities', error);
    setWeatherStatus('Не удалось выполнить поиск городов. Проверьте подключение к интернету и повторите попытку.', 'error');
  }
}

async function loadWeather(city: CityInfo): Promise<void> {
  if (weatherBusy) return;
  weatherBusy = true;
  updateWeatherControls();
  setWeatherStatus(`Загружаем прогноз для города ${city.name}…`, 'info');
  try {
    const weather = await fetchWeather(city);
    const next = await invoke<MengjiState>('save_weather_state', { weather });
    applyState(next);
    setWeatherStatus('');
    showToast(`Прогноз для города ${city.name} сохранён`);
  } catch (error) {
    console.error('failed to load weather', error);
    const message = `Не удалось загрузить прогноз: ${errorMessage(error, 'проверьте подключение к интернету')}`;
    setWeatherStatus(message, 'error');
    showToast(message, 'error');
  } finally {
    weatherBusy = false;
    updateWeatherControls();
  }
}

function refreshCurrentWeather(): void {
  const weather = state?.weather;
  if (!weather) {
    setWeatherStatus('Сначала выберите город в разделе «Погода».', 'info');
    return;
  }
  void loadWeather(weather.city);
}

// ---------------------------------------------------------------------------
// Work and tasks
// ---------------------------------------------------------------------------

const newTaskForm = document.querySelector<HTMLFormElement>('#new-task-form')!;
const taskTitleInput = byId<HTMLInputElement>('task-title');
const taskDurationSelect = byId<HTMLSelectElement>('task-duration');
const activeTaskContainer = byId<HTMLDivElement>('active-task-container');
const taskHistoryEl = byId<HTMLDivElement>('task-history');
const taskHistoryCount = byId<HTMLSpanElement>('task-history-count');
const workStatsEl = byId<HTMLDivElement>('work-stats');

function renderTasks(): void {
  if (!state) return;
  const stats = state.stats;
  workStatsEl.innerHTML = `
    <div class="mini-stat"><span>Задач выполнено</span><strong>${stats.tasksCompleted}</strong></div>
    <div class="mini-stat"><span>Время в задачах</span><strong>${esc(formatWorkDuration(stats.totalWorkMinutes))}</strong></div>
    <div class="mini-stat"><span>Монет заработано</span><strong>${stats.coinsEarned} 🪙</strong></div>
    <div class="mini-stat"><span>Еда / аптечка</span><strong>${stats.foodUsed} / ${stats.medsUsed}</strong></div>`;

  const task = state.activeTask;
  if (task) {
    const timing = taskTiming(task);
    activeTaskContainer.innerHTML = `
      <article class="card active-task-card">
        <div class="card-head">
          <div>
            <span class="eyebrow">Задача в работе</span>
            <h3>${esc(task.title)}</h3>
          </div>
          <span class="badge${timing.ready ? ' badge-green' : ''}" data-task-badge>${timing.ready ? 'Готово' : 'Идёт таймер'}</span>
        </div>
        ${taskProgressHtml(task)}
        <div class="task-reward">
          <span>🪙 ${task.rewardCoins} монет</span>
          <span>✨ ${task.rewardExp} опыта</span>
          <span>⏱️ ${task.minutes} мин</span>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary" type="button" data-task-finish ${timing.ready ? '' : 'disabled'}>${timing.ready ? '🎁 Забрать награду' : '⏳ Таймер ещё идёт'}</button>
          <button class="btn btn-soft" type="button" data-task-cancel>Отменить задачу</button>
        </div>
      </article>`;
  } else {
    activeTaskContainer.innerHTML = '';
  }

  const history = state.taskHistory;
  taskHistoryCount.textContent = history.length > 0 ? `${history.length} записей` : '';
  if (history.length === 0) {
    taskHistoryEl.innerHTML = '<p class="empty-note">История пока пуста. Завершённые и отменённые задачи появятся здесь.</p>';
    return;
  }
  taskHistoryEl.innerHTML = `<div class="task-history">${history
    .map((item) => {
      const done = item.status === 'done';
      const badge = done
        ? `<span class="badge badge-green">+${item.rewardCoins} 🪙</span>`
        : '<span class="badge badge-gray">Отменена</span>';
      const meta = done
        ? `Завершена ${esc(formatMoment(item.completedAt))} · ${item.minutes} мин · +${item.rewardExp} опыта`
        : `Отменена ${esc(formatMoment(item.completedAt))} · ${item.minutes} мин`;
      return `
        <div class="history-row">
          <div class="history-main">
            <strong>${esc(item.title)}</strong>
            <span>${meta}</span>
          </div>
          ${badge}
        </div>`;
    })
    .join('')}</div>`;
}

function updateTaskClocks(): void {
  const task = state?.activeTask;
  if (!task) return;
  const timing = taskTiming(task);
  for (const element of document.querySelectorAll<HTMLElement>('[data-task-countdown]')) {
    element.textContent = timing.label;
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-task-progress]')) {
    element.style.width = `${timing.percent}%`;
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-task-state]')) {
    element.textContent = timing.ready ? 'Можно забрать награду' : `Длительность: ${task.minutes} мин`;
  }
  for (const element of document.querySelectorAll<HTMLElement>('[data-task-badge]')) {
    element.textContent = timing.ready ? 'Готово' : 'Идёт таймер';
    element.classList.toggle('badge-green', timing.ready);
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-task-finish]')) {
    button.disabled = !timing.ready;
    button.textContent = timing.ready ? '🎁 Забрать награду' : '⏳ Таймер ещё идёт';
  }
}

// ---------------------------------------------------------------------------
// Shop
// ---------------------------------------------------------------------------

const shopContent = byId<HTMLDivElement>('shop-content');

function renderShop(): void {
  if (!state) return;
  byId<HTMLElement>('shop-coins').textContent = String(state.coins);
  shopContent.innerHTML = SHOP_GROUPS.map((group) => {
    const items = state!.shop.filter((item) => item.category === group.category);
    if (items.length === 0) return '';
    return `
      <div class="shop-group">
        <h3>${group.icon} ${group.title}</h3>
        <div class="shop-grid">
          ${items
            .map(
              (item) => `
                <article class="shop-card">
                  <div class="shop-card-top">
                    <span class="shop-icon" aria-hidden="true">${item.icon}</span>
                    <div>
                      <div class="shop-name">${esc(item.name)}</div>
                      <div class="shop-price">${item.price} 🪙</div>
                    </div>
                  </div>
                  <p class="shop-desc">${esc(item.description)}</p>
                  <div class="shop-effect">${esc(item.effectText)}</div>
                  <div class="shop-foot">
                    <span class="owned">В сумке: <strong>${item.owned}</strong></span>
                    <div class="shop-actions">
                      <button class="btn btn-soft btn-small" type="button" data-buy="${item.id}" ${item.affordable ? '' : 'disabled'}>Купить</button>
                      <button class="btn btn-primary btn-small" type="button" data-use="${item.id}" ${item.owned > 0 ? '' : 'disabled'}>Использовать</button>
                    </div>
                  </div>
                </article>`,
            )
            .join('')}
        </div>
      </div>`;
  }).join('');
}

// ---------------------------------------------------------------------------
// Pets, achievements and custom gallery
// ---------------------------------------------------------------------------

const petsCardsEl = byId<HTMLDivElement>('pets-cards');
const achievementsGridEl = byId<HTMLDivElement>('achievements-grid');
const achievementsCountEl = byId<HTMLSpanElement>('achievements-count');
const customPetsGridEl = byId<HTMLDivElement>('custom-pets-grid');
const customCountEl = byId<HTMLSpanElement>('custom-count');

function petCardHtml(pet: PetDto, active: boolean): string {
  return `
    <article class="pet-card${active ? ' is-active' : ''}">
      <div class="pet-card-top">
        <img class="pet-avatar" src="${petImage(pet.id)}" alt="${esc(pet.name)}" />
        <div class="pet-card-title">
          <div class="pet-name-line">
            <h3>${esc(pet.name)}</h3>
            ${active ? '<span class="badge badge-green">Активный питомец</span>' : '<span class="badge badge-gray">В запасе</span>'}
          </div>
          <span class="pet-sub">Персонаж «${esc(pet.character)}» · Уровень ${pet.level}</span>
        </div>
      </div>
      ${vitalsRowsHtml(pet)}
      <div class="pet-card-foot">
        <span class="hint">${active ? 'Сейчас живёт на рабочем столе' : 'Может заменить активного питомца'}</span>
        <button class="btn btn-small ${active ? 'btn-soft' : 'btn-primary'}" type="button" data-select-pet="${pet.id}" ${active ? 'disabled' : ''}>${active ? 'Выбран' : 'Сделать активным'}</button>
      </div>
    </article>`;
}

function renderPets(): void {
  if (!state) return;
  petsCardsEl.innerHTML = state.pets
    .map((pet) => petCardHtml(pet, pet.id === state!.activePet))
    .join('');

  const unlockedCount = ACHIEVEMENTS.filter((item) => typeof state!.unlocked[item.id] === 'number').length;
  achievementsCountEl.textContent = `${unlockedCount} из ${ACHIEVEMENTS.length}`;
  achievementsGridEl.innerHTML = ACHIEVEMENTS.map((item) => {
    const unlockedAt = state!.unlocked[item.id];
    const isUnlocked = typeof unlockedAt === 'number';
    return `
      <div class="achievement${isUnlocked ? ' is-unlocked' : ''}">
        <span class="ach-ico" aria-hidden="true">${item.icon}</span>
        <div class="ach-body">
          <div class="ach-name">
            <span>${esc(item.name)}</span>
            ${isUnlocked ? '<span class="badge badge-green">Получено</span>' : ''}
          </div>
          <span class="ach-desc">${esc(item.description)}</span>
          <span class="ach-reward">${isUnlocked ? `Награда получена: +${item.reward} 🪙` : `Награда: +${item.reward} 🪙`}</span>
        </div>
      </div>`;
  }).join('');

  customCountEl.textContent = state.customPets.length > 0 ? `${state.customPets.length} в галерее` : '';
  if (state.customPets.length === 0) {
    customPetsGridEl.innerHTML = '<p class="empty-note">Галерея пока пуста. Добавьте первое изображение — оно появится здесь.</p>';
    return;
  }
  customPetsGridEl.innerHTML = state.customPets
    .map(
      (pet: CustomPetDto) => `
        <article class="custom-pet-card">
          <img data-custom-img="${esc(pet.id)}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="${esc(pet.name)}" />
          <span class="custom-pet-name">${esc(pet.name)}</span>
          <span class="custom-pet-date">${esc(formatMoment(pet.addedAt))}</span>
          <button class="btn btn-small btn-danger" type="button" data-remove-pet="${esc(pet.id)}">Удалить</button>
        </article>`,
    )
    .join('');
  void loadCustomImages();
}

async function loadCustomImages(): Promise<void> {
  if (!state) return;
  for (const pet of state.customPets) {
    if (customImages.has(pet.id)) continue;
    try {
      const dataUrl = await invoke<string>('get_custom_pet_image', { id: pet.id });
      customImages.set(pet.id, dataUrl);
    } catch (error) {
      console.error('failed to load custom pet image', error);
    }
  }
  for (const img of document.querySelectorAll<HTMLImageElement>('img[data-custom-img]')) {
    const id = img.dataset.customImg ?? '';
    const dataUrl = customImages.get(id);
    if (dataUrl) img.src = dataUrl;
  }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

function resolveImageMime(file: File): string | null {
  const allowed = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  if (allowed.includes(file.type)) return file.type;
  const name = file.name.toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.gif')) return 'image/gif';
  if (name.endsWith('.webp')) return 'image/webp';
  return null;
}

// ---------------------------------------------------------------------------
// About
// ---------------------------------------------------------------------------

const resetDialog = document.querySelector<HTMLDialogElement>('#reset-dialog')!;

function renderAbout(): void {
  if (!state) return;
  byId<HTMLSpanElement>('about-version').textContent = state.appVersion;
}

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

function bindUi(): void {
  for (const button of navButtons) {
    button.addEventListener('click', () => {
      const view = button.dataset.view as ViewId | undefined;
      if (view && view in VIEW_META) switchView(view);
    });
  }

  document.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-goto]');
    if (!target) return;
    const view = target.dataset.goto as ViewId | undefined;
    if (view && view in VIEW_META) switchView(view);
  });

  // Weather
  weatherCityInput.addEventListener('input', () => {
    window.clearTimeout(searchDebounce);
    searchDebounce = window.setTimeout(() => void runCitySearch(), 500);
  });
  weatherCityInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideWeatherResults();
  });
  document.querySelector<HTMLFormElement>('#weather-search-form')!.addEventListener('submit', (event) => {
    event.preventDefault();
    window.clearTimeout(searchDebounce);
    void runCitySearch();
  });
  weatherRefreshBtn.addEventListener('click', refreshCurrentWeather);
  weatherDetailBtn.addEventListener('click', () => {
    void invoke('open_weather_detail').catch((error) => {
      showToast(errorMessage(error, 'Не удалось открыть окно подробного прогноза'), 'error');
    });
  });

  // Tasks
  newTaskForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void submitNewTask();
  });
  activeTaskContainer.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const finish = target?.closest<HTMLButtonElement>('[data-task-finish]');
    const cancel = target?.closest<HTMLButtonElement>('[data-task-cancel]');
    const activeId = state?.activeTask?.id;
    if (!activeId) return;
    if (finish && !finish.disabled) {
      void runTaskAction('finish_work_task', { id: activeId }, 'Задача выполнена — награда начислена!');
    } else if (cancel) {
      void runTaskAction('cancel_work_task', { id: activeId }, 'Задача отменена');
    }
  });

  // Shop
  shopContent.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const buyBtn = target?.closest<HTMLButtonElement>('[data-buy]');
    const useBtn = target?.closest<HTMLButtonElement>('[data-use]');
    if (buyBtn && !buyBtn.disabled) {
      const item = state?.shop.find((entry) => entry.id === buyBtn.dataset.buy);
      void buyItem(buyBtn.dataset.buy ?? '', item);
    } else if (useBtn && !useBtn.disabled) {
      const item = state?.shop.find((entry) => entry.id === useBtn.dataset.use);
      void useItem(useBtn.dataset.use ?? '', item);
    }
  });

  // Pets
  petsCardsEl.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-select-pet]');
    if (!button || button.disabled) return;
    const petId = button.dataset.selectPet as PetId | undefined;
    if (petId !== 'yier' && petId !== 'bubu') return;
    void selectPet(petId);
  });

  customPetsGridEl.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-remove-pet]');
    if (!button) return;
    const id = button.dataset.removePet ?? '';
    button.disabled = true;
    void removeCustomPet(id);
  });

  document.querySelector<HTMLFormElement>('#custom-pet-form')!.addEventListener('submit', (event) => {
    event.preventDefault();
    void addCustomPet();
  });

  // About / reset
  byId<HTMLButtonElement>('reset-progress-btn').addEventListener('click', () => {
    resetDialog.returnValue = '';
    resetDialog.showModal();
  });
  resetDialog.addEventListener('close', () => {
    if (resetDialog.returnValue !== 'confirm') return;
    void resetProgress();
  });
}

async function submitNewTask(): Promise<void> {
  const title = taskTitleInput.value.trim();
  if (!title) {
    taskTitleInput.focus();
    showToast('Введите название задачи', 'error');
    return;
  }
  const minutes = Number(taskDurationSelect.value);
  try {
    const next = await invoke<MengjiState>('start_work_task', { title, minutes });
    applyState(next);
    newTaskForm.reset();
    showToast(`Задача «${title}» запущена на ${minutes} мин`);
  } catch (error) {
    showToast(errorMessage(error, 'Не удалось начать задачу'), 'error');
  }
}

async function runTaskAction(action: string, args: Record<string, unknown>, toast: string): Promise<void> {
  try {
    const next = await invoke<MengjiState>(action, args);
    applyState(next);
    showToast(toast);
  } catch (error) {
    showToast(errorMessage(error, 'Не удалось обновить задачу'), 'error');
  }
}

async function buyItem(itemId: string, item: ShopItem | undefined): Promise<void> {
  try {
    const next = await invoke<MengjiState>('buy_shop_item', { itemId });
    applyState(next);
    showToast(`Куплено: ${item?.name ?? 'товар'}`);
  } catch (error) {
    showToast(errorMessage(error, 'Не удалось купить товар'), 'error');
  }
}

async function useItem(itemId: string, item: ShopItem | undefined): Promise<void> {
  try {
    const next = await invoke<MengjiState>('use_shop_item', { itemId });
    applyState(next);
    showToast(`Использовано: ${item?.name ?? 'товар'} — питомец доволен!`);
  } catch (error) {
    showToast(errorMessage(error, 'Не удалось использовать предмет'), 'error');
  }
}

async function selectPet(petId: PetId): Promise<void> {
  try {
    const next = await invoke<MengjiState>('set_active_pet', { petId });
    applyState(next);
    showToast(`Активный питомец — ${PET_NAMES[petId]}`);
  } catch (error) {
    showToast(errorMessage(error, 'Не удалось сменить питомца'), 'error');
  }
}

async function addCustomPet(): Promise<void> {
  const form = document.querySelector<HTMLFormElement>('#custom-pet-form')!;
  const nameInput = byId<HTMLInputElement>('custom-pet-name');
  const fileInput = byId<HTMLInputElement>('custom-pet-file');
  const statusEl = byId<HTMLParagraphElement>('custom-pet-status');
  const file = fileInput.files?.[0];
  if (!file) {
    statusEl.textContent = 'Выберите изображение для галереи.';
    statusEl.dataset.tone = 'error';
    return;
  }
  const mime = resolveImageMime(file);
  if (!mime) {
    statusEl.textContent = 'Поддерживаются только PNG, JPEG, GIF и WebP.';
    statusEl.dataset.tone = 'error';
    return;
  }
  if (file.size > 3 * 1024 * 1024) {
    statusEl.textContent = 'Файл слишком большой: максимальный размер — 3 МБ.';
    statusEl.dataset.tone = 'error';
    return;
  }
  statusEl.textContent = 'Сохраняем изображение…';
  statusEl.dataset.tone = 'info';
  try {
    const dataBase64 = await fileToDataUrl(file);
    const next = await invoke<MengjiState>('add_custom_pet', {
      name: nameInput.value.trim(),
      mime,
      dataBase64,
    });
    applyState(next);
    form.reset();
    statusEl.textContent = '';
    delete statusEl.dataset.tone;
    showToast('Питомец добавлен в галерею');
  } catch (error) {
    const message = errorMessage(error, 'Не удалось добавить изображение');
    statusEl.textContent = message;
    statusEl.dataset.tone = 'error';
    showToast(message, 'error');
  }
}

async function removeCustomPet(id: string): Promise<void> {
  try {
    const next = await invoke<MengjiState>('remove_custom_pet', { id });
    customImages.delete(id);
    applyState(next);
    showToast('Изображение удалено из галереи');
  } catch (error) {
    showToast(errorMessage(error, 'Не удалось удалить изображение'), 'error');
    renderPets();
  }
}

async function resetProgress(): Promise<void> {
  try {
    const next = await invoke<MengjiState>('reset_progress');
    applyState(next);
    showToast('Прогресс сброшен');
  } catch (error) {
    showToast(errorMessage(error, 'Не удалось сбросить прогресс'), 'error');
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function boot(): void {
  initSettingsPanel();
  initVoiceView();
  bindUi();
  switchView('overview');

  void listenEvent<MengjiState>('mengji-state-updated', (next) => applyState(next));
  void listenEvent<WeatherCache>('weather-updated', (weather) => {
    if (!state) return;
    state = { ...state, weather };
    renderWeather();
    renderOverview();
  });
  void listenEvent<PetPreferences>('pet-preferences', (preferences) => {
    if (!state) return;
    if (preferences.character !== PET_CHARACTERS[state.activePet]) {
      void refreshState();
    }
  });

  window.addEventListener('focus', () => {
    void refreshState();
  });

  window.setInterval(updateTaskClocks, 1000);
  void refreshState();
}

boot();
