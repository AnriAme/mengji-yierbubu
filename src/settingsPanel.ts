import {
  defaultRestReminder,
  formatVersion,
  tauri,
  type AutostartState,
  type LinuxInputStatus,
  type MacosInputStatus,
  type ManualCheckResult,
  type PetPreferences,
  type PetSettings,
  type PreferenceChange,
  type RestReminderPreferences,
  type UpdateMode,
} from './desktopApi';
import { defaultKeyboardLayout, isKeyboardLayout } from './keyboard';

const UPDATE_DISABLED_FALLBACK = 'Проверка обновлений в этой сборке носит информационный характер.';

function isUpdateMode(value: string): value is UpdateMode {
  return value === 'manual' || value === 'auto';
}

function mustQuery<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`В разметке панели настроек нет элемента ${selector}`);
  return element;
}

export function initSettingsPanel(): void {
  const form = mustQuery<HTMLFormElement>('#pet-settings-form');
  const fields = mustQuery<HTMLFieldSetElement>('#settings-fields');
  const status = mustQuery<HTMLParagraphElement>('#pet-settings-status');
  const appVersionLabel = mustQuery<HTMLSpanElement>('#app-version');
  const updateCheckAction = mustQuery<HTMLButtonElement>('#update-check-action');
  const updateCheckLatest = mustQuery<HTMLSpanElement>('#update-check-latest');
  const updateMessage = mustQuery<HTMLParagraphElement>('#update-message');
  const updateModeSelect = mustQuery<HTMLSelectElement>('#update-mode');
  const deviceDirection = mustQuery<HTMLSelectElement>('#device-direction');
  const keyboardLayout = mustQuery<HTMLSelectElement>('#keyboard-layout');
  const autostartInput = mustQuery<HTMLInputElement>('#autostart');
  const autostartGameModeRow = mustQuery<HTMLDivElement>('#autostart-game-mode-row');
  const autostartGameModeInput = mustQuery<HTMLInputElement>('#autostart-game-mode');
  const autostartStatus = mustQuery<HTMLParagraphElement>('#autostart-status');
  const gameMode = mustQuery<HTMLElement>('#game-mode');
  const gameModeAction = mustQuery<HTMLButtonElement>('#game-mode-action');
  const gameModeActive = mustQuery<HTMLSpanElement>('#game-mode-active');
  const gameModeStatus = mustQuery<HTMLParagraphElement>('#game-mode-status');
  const gameModeDialog = mustQuery<HTMLDialogElement>('#game-mode-dialog');
  const macosInput = mustQuery<HTMLDivElement>('#macos-input');
  const macosInputAction = mustQuery<HTMLButtonElement>('#macos-input-action');
  const macosInputStatus = mustQuery<HTMLParagraphElement>('#macos-input-status');
  const macosOverFullscreen = mustQuery<HTMLDivElement>('#macos-over-fullscreen');
  const linuxInputStatus = mustQuery<HTMLParagraphElement>('#linux-input-status');
  const restReminderEnabled = mustQuery<HTMLInputElement>('#rest-reminder-enabled');
  const restReminderOptions = mustQuery<HTMLFieldSetElement>('#rest-reminder-options');
  const restReminderMinutes = mustQuery<HTMLInputElement>('#rest-reminder-minutes');
  const restReminderCondition = mustQuery<HTMLSelectElement>('#rest-reminder-condition');
  const restReminderRule = mustQuery<HTMLParagraphElement>('#rest-reminder-rule');

  const statusEl = status;
  const fieldsEl = fields;
  const updateMessageEl = updateMessage;

  const ranges = (['scale', 'opacity'] as const).map((kind) => ({
    kind,
    input: document.querySelector<HTMLInputElement>(`#pet-${kind}`)!,
    output: document.querySelector<HTMLOutputElement>(`#${kind}-value`)!,
  }));

  const linuxInputLabels: Record<LinuxInputStatus, string> = {
    running: 'Глобальная синхронизация клавиатуры и мыши X11 готова; её можно приостановить в контекстном меню питомца.',
    wayland: 'Сейчас используется сеанс Wayland: питомец реагирует только на ввод внутри своего окна. Чтобы синхронизировать ввод из других приложений, выйдите из системы и выберите на экране входа «Ubuntu on Xorg».',
    unavailable: 'Не удалось запустить глобальную синхронизацию клавиатуры и мыши. Убедитесь, что используется сеанс «Ubuntu on Xorg» и установлены libx11-6 и libxi6, затем откройте приложение заново.',
  };
  const macosInputLabels: Record<MacosInputStatus, { action?: string; detail: string }> = {
    running: { action: 'Приостановить', detail: 'Питомец может реагировать на ввод в фоне.' },
    paused: { action: 'Возобновить', detail: 'Глобальная синхронизация клавиатуры и мыши приостановлена.' },
    needsPermission: {
      action: 'Запросить доступ',
      detail: 'Разрешите Mengji × YIERBUBU в «Системные настройки → Конфиденциальность и безопасность → Мониторинг ввода». Если система предложит, откройте приложение заново.',
    },
    unavailable: { action: 'Повторить', detail: 'Не удалось включить синхронизацию ввода. Повторите попытку или откройте приложение заново.' },
    unsupported: { detail: 'Для глобальной синхронизации клавиатуры и мыши требуется macOS 10.15 или новее.' },
  };

  let macosInputState: MacosInputStatus | undefined;
  let macosInputUpdating = false;
  let macosInputRefreshPending = false;
  let autostartEnabled = false;
  let autostartGameMode: boolean | undefined;
  let autostartUpdating = false;
  let currentGameMode = false;
  let updateChecking = false;
  let saving = Promise.resolve();
  let savedRestReminder = defaultRestReminder;
  let restReminderRevision = 0;

  function showUpdateMessage(text: string, tone: 'info' | 'error'): void {
    updateMessageEl.textContent = text;
    updateMessageEl.dataset.tone = tone;
    updateMessageEl.hidden = false;
  }

  function clearUpdateMessage(): void {
    updateMessageEl.textContent = '';
    delete updateMessageEl.dataset.tone;
    updateMessageEl.hidden = true;
  }

  function resetUpdateCheckButton(): void {
    updateCheckLatest!.hidden = true;
    updateCheckAction!.hidden = false;
    updateCheckAction!.disabled = false;
    updateCheckAction!.textContent = 'Проверить обновления';
  }

  async function runUpdateCheck(): Promise<void> {
    if (!tauri || updateChecking) return;
    updateChecking = true;
    clearUpdateMessage();
    updateCheckLatest!.hidden = true;
    updateCheckAction!.hidden = false;
    updateCheckAction!.disabled = true;
    updateCheckAction!.textContent = 'Проверка…';
    try {
      const result = await tauri.core.invoke<ManualCheckResult>('check_for_updates');
      if (result.status === 'upToDate') {
        updateCheckAction!.hidden = true;
        updateCheckLatest!.hidden = false;
        updateCheckLatest!.textContent = 'Установлена последняя версия';
        clearUpdateMessage();
      } else if (result.status === 'available') {
        resetUpdateCheckButton();
        showUpdateMessage(`Доступна новая версия ${formatVersion(result.version)}`, 'info');
      } else if (result.status === 'disabled') {
        resetUpdateCheckButton();
        showUpdateMessage(result.message || UPDATE_DISABLED_FALLBACK, 'info');
      } else {
        resetUpdateCheckButton();
        showUpdateMessage(result.message || 'Не удалось проверить обновления. Проверьте подключение к сети и повторите попытку', 'error');
      }
    } catch (error) {
      console.error('failed to check for updates', error);
      resetUpdateCheckButton();
      showUpdateMessage('Не удалось проверить обновления. Проверьте подключение к сети и повторите попытку', 'error');
    } finally {
      updateChecking = false;
    }
  }

  function displayPercentage(input: HTMLInputElement, output: HTMLOutputElement): void {
    const label = `${input.value}%`;
    output.value = label;
    input.setAttribute('aria-valuetext', label);
  }

  function displayAutostart(enabled: boolean, gameModeState: boolean | undefined): void {
    autostartEnabled = enabled;
    autostartGameMode = gameModeState;
    autostartInput!.checked = enabled;
    autostartGameModeRow!.hidden = gameModeState === undefined || !enabled;
    autostartGameModeInput!.checked = gameModeState === true;
  }

  function showAutostartStatus(message: string, tone?: 'error'): void {
    autostartStatus!.textContent = message;
    if (tone) {
      autostartStatus!.dataset.tone = tone;
    } else {
      delete autostartStatus!.dataset.tone;
    }
  }

  function updateRestReminderOptions(): void {
    restReminderOptions!.disabled = !restReminderEnabled!.checked;
    restReminderRule!.textContent = restReminderCondition!.value === 'interval'
      ? 'Напоминать через заданный интервал; во время отлынивания таймер продолжает идти.'
      : 'Таймер сбрасывается, когда питомец отлынивает в кресле или тайком играет в телефоне.';
  }

  function displayRestReminder(preferences: RestReminderPreferences): void {
    restReminderEnabled!.checked = preferences.enabled;
    restReminderMinutes!.value = String(preferences.minutes);
    restReminderCondition!.value = preferences.condition;
    updateRestReminderOptions();
  }

  function displayPreferences(preferences: PetPreferences, overFullscreen?: boolean): void {
    for (const { kind, input, output } of ranges) {
      input.value = String(preferences[kind]);
      displayPercentage(input, output);
    }
    deviceDirection!.value = String(preferences.devicesFacePet);
    keyboardLayout!.value = isKeyboardLayout(preferences.keyboardLayout)
      ? preferences.keyboardLayout : defaultKeyboardLayout;
    updateModeSelect!.value = isUpdateMode(preferences.updateMode) ? preferences.updateMode : 'manual';
    macosOverFullscreen!.hidden = overFullscreen === undefined;
    for (const input of form!.querySelectorAll<HTMLInputElement>('input[type="radio"], input[type="checkbox"]')) {
      if (input === autostartInput || input === autostartGameModeInput || input === restReminderEnabled) {
        continue;
      }
      if (input.name === 'overFullscreen') {
        input.checked = overFullscreen === true;
        continue;
      }
      const value = preferences[input.name as keyof PetPreferences];
      input.checked = input.type === 'radio' ? input.value === String(value) : value === true;
    }
    savedRestReminder = preferences.restReminder ?? defaultRestReminder;
    displayRestReminder(savedRestReminder);
  }

  function showError(message: string, error?: unknown): void {
    if (error) console.error(message, error);
    statusEl.textContent = message;
    statusEl.hidden = false;
  }

  async function loadSettings(): Promise<void> {
    if (!tauri) {
      showError('Откройте настройки из панели Mengji × YIERBUBU.');
      return;
    }
    try {
      const {
        appVersion,
        preferences,
        autostart,
        autostartGameMode: autostartGameModeEnabled,
        gameMode: gameModeEnabled,
        macosInput: macosInputValue,
        overFullscreen,
        linuxInput,
      } = await tauri.core.invoke<PetSettings>('get_pet_settings');
      appVersionLabel!.textContent = `Текущая версия ${formatVersion(appVersion)}`;
      currentGameMode = gameModeEnabled === true;
      displayPreferences(preferences, overFullscreen);
      displayAutostart(autostart, autostartGameModeEnabled);
      displayMacosInput(macosInputValue);
      gameMode!.hidden = gameModeEnabled === undefined;
      gameModeAction!.hidden = gameModeEnabled === true;
      gameModeActive!.hidden = gameModeEnabled !== true;
      linuxInputStatus!.hidden = linuxInput === undefined;
      linuxInputStatus!.textContent = linuxInput === undefined ? '' : linuxInputLabels[linuxInput];
      fieldsEl.disabled = false;
    } catch (error) {
      showError('Не удалось прочитать настройки питомца.', error);
    }
  }

  gameModeAction.addEventListener('click', () => {
    gameModeStatus.textContent = '';
    gameModeDialog.showModal();
  });

  gameModeDialog.addEventListener('submit', async (event) => {
    if (!tauri || (event as SubmitEvent).submitter?.getAttribute('value') !== 'restart') return;
    event.preventDefault();
    fieldsEl.disabled = true;
    gameModeDialog.close();
    gameModeStatus.textContent = 'Запрос прав администратора Windows…';
    try {
      await saving;
      await tauri.core.invoke('restart_in_game_mode');
    } catch (error) {
      gameModeStatus.textContent = typeof error === 'string' ? error : 'Не удалось перезапустить Mengji × YIERBUBU. Повторите попытку.';
      fieldsEl.disabled = false;
      gameModeAction.focus();
    }
  });

  function displayMacosInput(state: MacosInputStatus | undefined): void {
    macosInputState = state;
    macosInput.hidden = state === undefined;
    if (state === undefined) return;
    const { action, detail } = macosInputLabels[state];
    macosInputAction.hidden = action === undefined;
    macosInputAction.textContent = action ?? '';
    macosInputStatus.textContent = detail;
  }

  async function updateMacosInput(enabled?: boolean): Promise<void> {
    if (!tauri || macosInputState === undefined) return;
    const refreshing = enabled === undefined;
    if (macosInputUpdating) {
      if (refreshing) macosInputRefreshPending = true;
      return;
    }
    macosInputUpdating = true;
    macosInputAction.disabled = true;
    try {
      if (refreshing) {
        const settings = await tauri.core.invoke<PetSettings>('get_pet_settings');
        displayMacosInput(settings.macosInput);
      } else {
        displayMacosInput(await tauri.core.invoke<MacosInputStatus>('set_macos_input', { enabled }));
        statusEl.hidden = true;
      }
    } catch (error) {
      showError(refreshing ? 'Не удалось прочитать состояние синхронизации ввода.' : 'Не удалось обновить состояние синхронизации ввода.', error);
    } finally {
      macosInputUpdating = false;
      macosInputAction.disabled = false;
      if (macosInputRefreshPending) {
        macosInputRefreshPending = false;
        void updateMacosInput();
      }
    }
  }

  window.addEventListener('focus', () => {
    void updateMacosInput();
  });

  macosInputAction.addEventListener('click', () => {
    void updateMacosInput(macosInputState !== 'running');
  });

  function preferenceFor(input: EventTarget | null): PreferenceChange | undefined {
    if (input === updateModeSelect && isUpdateMode(updateModeSelect.value)) {
      return { kind: 'updateMode', value: updateModeSelect.value };
    }
    if (input === deviceDirection) return { kind: 'devicesFacePet', value: deviceDirection.value === 'true' };
    if (input === keyboardLayout && isKeyboardLayout(keyboardLayout.value)) {
      return { kind: 'keyboardLayout', value: keyboardLayout.value };
    }
    if (!(input instanceof HTMLInputElement)) return undefined;
    switch (input.name) {
      case 'character':
        return { kind: 'character', value: input.value === '布布' ? '布布' : '一二' };
      case 'alwaysOnTop':
        return { kind: 'alwaysOnTop', value: input.checked };
      case 'keyProjection':
        return { kind: 'keyProjection', value: input.checked };
      case 'overFullscreen':
        return { kind: input.name, value: input.checked } as PreferenceChange;
    }
    return undefined;
  }

  async function updateAutostart(enabled: boolean, gameModeRequested: boolean): Promise<void> {
    if (!tauri || autostartUpdating) {
      displayAutostart(autostartEnabled, autostartGameMode);
      return;
    }
    autostartUpdating = true;
    autostartInput.disabled = true;
    autostartGameModeInput.disabled = true;
    const mayRequestElevation =
      autostartGameMode !== undefined &&
      !currentGameMode &&
      (gameModeRequested || autostartGameMode === true);
    showAutostartStatus(mayRequestElevation ? 'Запрос прав администратора Windows…' : '');
    try {
      const result = await tauri.core.invoke<AutostartState>('set_autostart', {
        enabled,
        gameMode: gameModeRequested,
      });
      displayAutostart(result.enabled, result.gameMode);
      showAutostartStatus('');
      statusEl.hidden = true;
    } catch (error) {
      displayAutostart(autostartEnabled, autostartGameMode);
      showAutostartStatus(
        typeof error === 'string' ? error : 'Не удалось обновить автозапуск. Повторите попытку.',
        'error',
      );
    } finally {
      autostartUpdating = false;
      autostartInput.disabled = false;
      autostartGameModeInput.disabled = false;
    }
  }

  autostartInput.addEventListener('change', () => {
    void updateAutostart(autostartInput.checked, false);
  });

  autostartGameModeInput.addEventListener('change', () => {
    void updateAutostart(true, autostartGameModeInput.checked);
  });

  async function savePreference(change: PreferenceChange): Promise<boolean> {
    try {
      await tauri?.core.invoke('set_pet_preference', { change });
      statusEl.hidden = true;
      return true;
    } catch (error) {
      showError('Не удалось сохранить настройки.', error);
      return false;
    }
  }

  for (const { kind, input, output } of ranges) {
    let pending: number | undefined;
    let queued = false;
    input.addEventListener('input', () => {
      displayPercentage(input, output);
      pending = input.valueAsNumber;
      if (queued) return;
      queued = true;
      saving = saving.then(async () => {
        while (pending !== undefined) {
          const value = pending;
          pending = undefined;
          await savePreference({ kind, value } as PreferenceChange);
        }
        queued = false;
      });
    });
  }

  updateCheckAction.addEventListener('click', () => {
    void runUpdateCheck();
  });

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('change', (event) => {
    const target = event.target;
    if (target === restReminderEnabled || target === restReminderMinutes || target === restReminderCondition) {
      if (target === restReminderMinutes && !restReminderMinutes.reportValidity()) {
        restReminderMinutes.value = String(savedRestReminder.minutes);
        return;
      }
      updateRestReminderOptions();
      const revision = ++restReminderRevision;
      const value: RestReminderPreferences = {
        enabled: restReminderEnabled.checked,
        minutes: Number.isInteger(restReminderMinutes.valueAsNumber) ? restReminderMinutes.valueAsNumber : savedRestReminder.minutes,
        condition: restReminderCondition.value === 'interval' ? 'interval' : 'noFishing',
      };
      saving = saving.then(async () => {
        if (await savePreference({ kind: 'restReminder', value })) savedRestReminder = value;
        else if (revision === restReminderRevision) displayRestReminder(savedRestReminder);
      });
      return;
    }
    const change = preferenceFor(target);
    if (!change) return;
    saving = saving.then(async () => {
      const ok = await savePreference(change);
      if (ok && change.kind === 'updateMode' && change.value === 'auto') {
        void runUpdateCheck();
      }
    });
  });

  void tauri?.window.getCurrentWindow().listen<PetPreferences>('pet-preferences', ({ payload }) => {
    for (const input of form.querySelectorAll<HTMLInputElement>('input[type="radio"][name="character"]')) {
      input.checked = input.value === payload.character;
    }
  }).catch(console.error);

  void loadSettings();
}
