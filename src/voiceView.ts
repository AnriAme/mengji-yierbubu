import { errorMessage, invoke, listenEvent } from './mengjiApi';
import {
  clockText,
  formatDateTime,
  formatTemperature,
  powerActionText,
  type VoiceSettings,
  type VoiceStateDto,
} from './voiceApi';

interface Elements {
  badge: HTMLSpanElement;
  enabled: HTMLInputElement;
  tts: HTMLInputElement;
  widgetsStart: HTMLInputElement;
  wakeWords: HTMLInputElement;
  device: HTMLSelectElement;
  openWidgets: HTMLButtonElement;
  save: HTMLButtonElement;
  status: HTMLParagraphElement;
  testForm: HTMLFormElement;
  testInput: HTMLInputElement;
  heard: HTMLElement;
  reply: HTMLElement;
  timersCount: HTMLSpanElement;
  power: HTMLDivElement;
  timers: HTMLDivElement;
  weather: HTMLDivElement;
  clearHistory: HTMLButtonElement;
  history: HTMLDivElement;
}

let current: VoiceStateDto | null = null;
let els: Elements | null = null;

function mustQuery<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`voice view: ${selector} not found`);
  return element;
}

export function initVoiceView(): void {
  els = {
    badge: mustQuery('#voice-status-badge'),
    enabled: mustQuery('#voice-enabled'),
    tts: mustQuery('#voice-tts'),
    widgetsStart: mustQuery('#voice-widgets-start'),
    wakeWords: mustQuery('#voice-wake-words'),
    device: mustQuery('#voice-device'),
    openWidgets: mustQuery('#voice-open-widgets'),
    save: mustQuery('#voice-save'),
    status: mustQuery('#voice-status'),
    testForm: mustQuery('#voice-test-form'),
    testInput: mustQuery('#voice-test-input'),
    heard: mustQuery('#voice-heard'),
    reply: mustQuery('#voice-reply'),
    timersCount: mustQuery('#voice-timers-count'),
    power: mustQuery('#voice-power'),
    timers: mustQuery('#voice-timers'),
    weather: mustQuery('#voice-weather-mini'),
    clearHistory: mustQuery('#voice-clear-history'),
    history: mustQuery('#voice-history'),
  };

  els.enabled.addEventListener('change', () => void saveSettings());
  els.tts.addEventListener('change', () => void saveSettings());
  els.widgetsStart.addEventListener('change', () => void saveSettings());
  els.device.addEventListener('change', () => void saveSettings());
  els.wakeWords.addEventListener('change', () => void saveSettings());
  els.save.addEventListener('click', () => void saveSettings());
  els.openWidgets.addEventListener('click', () => {
    void invoke('open_voice_widgets').catch((error) =>
      showStatus(errorMessage(error, 'Не удалось открыть виджеты')),
    );
  });
  els.testForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void runTest();
  });
  els.clearHistory.addEventListener('click', () => {
    void invoke<VoiceStateDto>('clear_voice_history')
      .then(apply)
      .catch((error) => showStatus(errorMessage(error, 'Не удалось очистить историю')));
  });
  els.timers.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-timer-cancel]');
    if (!button) return;
    const id = Number(button.dataset.timerCancel);
    void invoke<VoiceStateDto>('cancel_voice_timer', { id })
      .then(apply)
      .catch((error) => showStatus(errorMessage(error, 'Не удалось отменить таймер')));
  });
  els.power.addEventListener('click', (event) => {
    if (!(event.target as HTMLElement).closest('[data-power-cancel]')) return;
    void invoke<VoiceStateDto>('cancel_power_timer')
      .then(apply)
      .catch((error) => showStatus(errorMessage(error, 'Не удалось отменить выключение')));
  });

  void listenEvent<VoiceStateDto>('voice-state-updated', (state) => apply(state));
  void loadDevices();
  void refresh();
  window.setInterval(updateCountdowns, 1000);
}

async function refresh(): Promise<void> {
  try {
    apply(await invoke<VoiceStateDto>('get_voice_state'));
  } catch (error) {
    showStatus(errorMessage(error, 'Не удалось загрузить настройки голоса'));
  }
}

async function loadDevices(): Promise<void> {
  if (!els) return;
  try {
    const devices = await invoke<string[]>('get_voice_devices');
    for (const name of devices) {
      if (![...els.device.options].some((option) => option.value === name)) {
        els.device.append(option(name, name));
      }
    }
  } catch {
    // A machine without a microphone simply has no extra devices.
  }
}

function option(value: string, label: string): HTMLOptionElement {
  const element = document.createElement('option');
  element.value = value;
  element.textContent = label;
  return element;
}

async function saveSettings(): Promise<void> {
  if (!els) return;
  const settings: VoiceSettings = {
    enabled: els.enabled.checked,
    tts: els.tts.checked,
    wakeWords: els.wakeWords.value
      .split(',')
      .map((word) => word.trim())
      .filter(Boolean),
    inputDevice: els.device.value || null,
    widgetsOnStart: els.widgetsStart.checked,
  };
  try {
    apply(await invoke<VoiceStateDto>('set_voice_settings', { settings }));
    showStatus('Настройки сохранены.');
  } catch (error) {
    showStatus(errorMessage(error, 'Не удалось сохранить настройки голоса'));
  }
}

async function runTest(): Promise<void> {
  if (!els) return;
  const text = els.testInput.value.trim();
  if (!text) return;
  try {
    const reply = await invoke<string>('run_voice_command', { text });
    showStatus(reply);
    els.testInput.value = '';
    await refresh();
  } catch (error) {
    showStatus(errorMessage(error, 'Не удалось выполнить команду'));
  }
}

function showStatus(message: string): void {
  if (!els) return;
  els.status.textContent = message;
  els.status.dataset.tone = 'info';
}

function apply(state: VoiceStateDto): void {
  if (!els) return;
  current = state;
  const { settings, status } = state;
  if (document.activeElement !== els.enabled) els.enabled.checked = settings.enabled;
  if (document.activeElement !== els.tts) els.tts.checked = settings.tts;
  if (document.activeElement !== els.widgetsStart) els.widgetsStart.checked = settings.widgetsOnStart;
  if (document.activeElement !== els.wakeWords) els.wakeWords.value = settings.wakeWords.join(', ');
  const savedDevice = settings.inputDevice ?? '';
  if (savedDevice && ![...els.device.options].some((option) => option.value === savedDevice)) {
    els.device.append(option(savedDevice, savedDevice));
  }
  if (document.activeElement !== els.device) els.device.value = savedDevice;

  els.heard.textContent = status.lastHeard || '—';
  els.reply.textContent = status.lastReply || '—';

  if (status.error) {
    setBadge('Ошибка', 'badge badge-amber');
    els.status.textContent = status.error;
    els.status.dataset.tone = 'error';
  } else if (!settings.enabled) {
    setBadge('Выключено', 'badge badge-gray');
  } else if (status.micReady) {
    setBadge(status.armed ? 'Слушаю' : 'Слушает', 'badge badge-green');
  } else {
    setBadge('Запуск…', 'badge badge-amber');
  }

  renderTimers(state);
  renderPower(state);
  renderWeather(state);
  renderHistory(state);
  updateCountdowns();
}

function setBadge(text: string, className: string): void {
  if (!els) return;
  els.badge.textContent = text;
  els.badge.className = className;
}

function renderTimers(state: VoiceStateDto): void {
  if (!els) return;
  els.timersCount.textContent = state.timers.length ? `${state.timers.length} активн.` : '';
  els.timers.replaceChildren();
  if (!state.timers.length) {
    els.timers.append(note('Таймеров нет. Скажите «поставь таймер на 10 минут».'));
    return;
  }
  for (const timer of [...state.timers].sort((a, b) => a.endsAt - b.endsAt)) {
    const row = document.createElement('div');
    row.className = 'voice-timer';
    const text = document.createElement('div');
    text.className = 'voice-timer-text';
    const label = document.createElement('strong');
    label.textContent = timer.label;
    const remaining = document.createElement('span');
    remaining.className = 'muted';
    remaining.dataset.countdown = String(timer.endsAt);
    text.append(label, remaining);
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-small btn-soft';
    cancel.dataset.timerCancel = String(timer.id);
    cancel.textContent = 'Отменить';
    row.append(text, cancel);
    els.timers.append(row);
  }
}

function renderPower(state: VoiceStateDto): void {
  if (!els) return;
  els.power.replaceChildren();
  const power = state.pendingPower;
  if (!power) {
    els.power.hidden = true;
    return;
  }
  els.power.hidden = false;
  els.power.className = `voice-power ${power.stage === 'confirm' ? 'is-confirm' : ''}`;
  const head = document.createElement('strong');
  head.textContent = `⏻ ${powerActionText(power.action)}`;
  const detail = document.createElement('span');
  if (power.stage === 'confirm') {
    detail.textContent = `Подтвердите: скажите «да» или «отмена» (${power.minutes ? `${power.minutes} мин` : 'сейчас'}).`;
  } else {
    detail.dataset.countdown = String(power.dueAt ?? 0);
  }
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn btn-small btn-soft';
  cancel.dataset.powerCancel = 'true';
  cancel.textContent = 'Отменить';
  const row = document.createElement('div');
  row.className = 'voice-power-row';
  row.append(head, detail, cancel);
  els.power.append(row);
}

function renderWeather(state: VoiceStateDto): void {
  if (!els) return;
  els.weather.replaceChildren();
  const weather = state.weather;
  if (!weather) {
    els.weather.append(note('Погода появится после команды «какая погода».'));
    return;
  }
  const card = document.createElement('div');
  card.className = 'voice-weather';
  const icon = document.createElement('span');
  icon.className = 'voice-weather-icon';
  icon.textContent = weather.icon;
  const info = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = `${formatTemperature(weather.temperature)} ${weather.city}`;
  const detail = document.createElement('span');
  detail.className = 'muted';
  detail.textContent = `${weather.description} · обновлено ${formatDateTime(weather.fetchedAt)}`;
  info.append(title, detail);
  card.append(icon, info);
  els.weather.append(card);
}

function renderHistory(state: VoiceStateDto): void {
  if (!els) return;
  els.history.replaceChildren();
  if (!state.history.length) {
    els.history.append(note('Здесь появятся ваши голосовые команды.'));
    return;
  }
  for (const entry of state.history) {
    const item = document.createElement('div');
    item.className = 'voice-history-item';
    const time = document.createElement('span');
    time.className = 'voice-history-time';
    time.textContent = formatTime(entry.at);
    const body = document.createElement('div');
    const heard = document.createElement('strong');
    heard.textContent = entry.heard;
    const reply = document.createElement('span');
    reply.className = 'muted';
    reply.textContent = entry.reply;
    body.append(heard, reply);
    item.append(time, body);
    els.history.append(item);
  }
}

function formatTime(timestamp: number): string {
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(
    new Date(timestamp),
  );
}

function note(text: string): HTMLParagraphElement {
  const element = document.createElement('p');
  element.className = 'empty-note';
  element.textContent = text;
  return element;
}

function updateCountdowns(): void {
  const now = Date.now();
  for (const element of document.querySelectorAll<HTMLElement>('[data-countdown]')) {
    const end = Number(element.dataset.countdown);
    if (!end) continue;
    const remaining = Math.max(0, Math.round((end - now) / 1000));
    element.textContent = remaining > 0 ? clockText(remaining) : 'готово';
  }
  if (current) {
    // Keep the "Слышу" line live while partial results arrive.
    if (els) {
      els.heard.textContent = current.status.lastHeard || '—';
      els.reply.textContent = current.status.lastReply || '—';
    }
  }
}
