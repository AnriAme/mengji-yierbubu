import './voiceWidgets.css';
import { invoke, listenEvent } from './mengjiApi';
import {
  clockText,
  formatTemperature,
  powerActionText,
  type VoiceStateDto,
} from './voiceApi';

let current: VoiceStateDto | null = null;

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`voice widgets: #${id} not found`);
  return found as T;
}

function init(): void {
  element('widget-listening').addEventListener('click', () => {
    if (!current) return;
    void invoke('set_voice_listening', { enabled: !current.settings.enabled }).catch(() => undefined);
  });
  element('widget-panel').addEventListener('click', () => {
    void invoke('open_voice_panel').catch(() => undefined);
  });
  element('widget-close').addEventListener('click', () => {
    void invoke('hide_voice_widgets').catch(() => undefined);
  });
  element('timers-list').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-timer]');
    if (!button) return;
    void invoke('cancel_voice_timer', { id: Number(button.dataset.timer) }).catch(() => undefined);
  });
  element('power-widget').addEventListener('click', (event) => {
    if (!(event.target as HTMLElement).closest('[data-power-cancel]')) return;
    void invoke('cancel_power_timer').catch(() => undefined);
  });

  void listenEvent<VoiceStateDto>('voice-state-updated', (state) => apply(state));
  void invoke<VoiceStateDto>('get_voice_state')
    .then(apply)
    .catch(() => undefined);
  window.setInterval(tick, 1000);
  tick();
}

function apply(state: VoiceStateDto): void {
  current = state;
  renderMic(state);
  renderTimers(state);
  renderPower(state);
  renderWeather(state);
  renderLast(state);
  tick();
}

function renderMic(state: VoiceStateDto): void {
  const dot = element('mic-dot');
  const status = element('mic-status');
  const detail = element('mic-detail');
  const listening = element<HTMLButtonElement>('widget-listening');
  dot.className = 'mic-dot';
  if (state.status.error) {
    dot.classList.add('is-error');
    status.textContent = 'Ошибка микрофона';
    detail.textContent = state.status.error;
  } else if (!state.settings.enabled) {
    status.textContent = 'Микрофон выключен';
    detail.textContent = 'Включите кнопкой ▶ или в панели';
  } else if (state.status.micReady) {
    dot.classList.add(state.status.armed ? 'is-armed' : 'is-live');
    status.textContent = state.status.armed ? 'Слушаю команду…' : 'Слушаю';
    detail.textContent = state.status.partial || 'Скажите «Бубу, …» или Ctrl+Alt+Пробел';
  } else {
    status.textContent = 'Запуск микрофона…';
    detail.textContent = 'Подождите немного';
  }
  listening.textContent = state.settings.enabled ? '⏸' : '▶';
  listening.title = state.settings.enabled ? 'Поставить микрофон на паузу' : 'Включить микрофон';
}

function renderTimers(state: VoiceStateDto): void {
  const widget = element('timers-widget');
  const list = element('timers-list');
  list.replaceChildren();
  if (!state.timers.length) {
    widget.hidden = true;
    return;
  }
  widget.hidden = false;
  for (const timer of [...state.timers].sort((a, b) => a.endsAt - b.endsAt)) {
    const row = document.createElement('div');
    row.className = 'timer-row';
    const label = document.createElement('div');
    label.className = 'timer-label';
    const name = document.createElement('strong');
    name.textContent = timer.label;
    const left = document.createElement('span');
    left.className = 'timer-left';
    left.dataset.end = String(timer.endsAt);
    label.append(name, left);
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'mini-btn';
    cancel.dataset.timer = String(timer.id);
    cancel.textContent = '✕';
    row.append(label, cancel);
    list.append(row);
  }
}

function renderPower(state: VoiceStateDto): void {
  const widget = element('power-widget');
  widget.replaceChildren();
  const power = state.pendingPower;
  if (!power) {
    widget.hidden = true;
    return;
  }
  widget.hidden = false;
  const row = document.createElement('div');
  row.className = 'power-row';
  const text = document.createElement('div');
  text.className = 'timer-label';
  const title = document.createElement('strong');
  title.textContent = `⏻ ${powerActionText(power.action)}`;
  const detail = document.createElement('span');
  detail.className = 'muted';
  if (power.stage === 'confirm') {
    detail.textContent = 'Скажите «да» или «отмена»';
  } else {
    detail.dataset.end = String(power.dueAt ?? 0);
  }
  text.append(title, detail);
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'mini-btn';
  cancel.dataset.powerCancel = 'true';
  cancel.textContent = 'Отменить';
  row.append(text, cancel);
  widget.append(row);
}

function renderWeather(state: VoiceStateDto): void {
  const widget = element('weather-widget');
  widget.replaceChildren();
  const weather = state.weather;
  if (!weather) {
    widget.hidden = true;
    return;
  }
  widget.hidden = false;
  const icon = document.createElement('span');
  icon.className = 'weather-icon';
  icon.textContent = weather.icon;
  const info = document.createElement('div');
  info.className = 'timer-label';
  const temperature = document.createElement('strong');
  temperature.className = 'weather-temp';
  temperature.textContent = formatTemperature(weather.temperature);
  const city = document.createElement('span');
  city.className = 'muted weather-city';
  city.textContent = `${weather.city} · ${weather.description}`;
  info.append(temperature, city);
  widget.append(icon, info);
}

function renderLast(state: VoiceStateDto): void {
  const widget = element('last-widget');
  const command = element('last-command');
  const reply = element('last-reply');
  const heard = state.status.lastHeard;
  if (!heard && !state.status.lastReply) {
    widget.hidden = true;
    return;
  }
  widget.hidden = false;
  command.textContent = heard || '—';
  reply.textContent = state.status.lastReply || '';
}

function tick(): void {
  const now = new Date();
  element('clock-time').textContent = new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(now);
  element('clock-date').textContent = new Intl.DateTimeFormat('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);

  const timestamp = Date.now();
  for (const node of document.querySelectorAll<HTMLElement>('[data-end]')) {
    const end = Number(node.dataset.end);
    if (!end) continue;
    const remaining = Math.max(0, Math.round((end - timestamp) / 1000));
    node.textContent = remaining > 0 ? clockText(remaining) : 'готово';
  }
}

init();
