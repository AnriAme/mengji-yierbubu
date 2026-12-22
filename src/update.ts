import './update.css';
import { formatVersion, tauri, type UpdatePromptState } from './desktopApi';

const versionEl = document.querySelector<HTMLParagraphElement>('#update-version')!;
const notesEl = document.querySelector<HTMLDivElement>('#update-notes')!;
const progressBox = document.querySelector<HTMLElement>('#progress-box')!;
const progressLabel = document.querySelector<HTMLSpanElement>('#progress-label')!;
const progressDetail = document.querySelector<HTMLSpanElement>('#progress-detail')!;
const progressBar = document.querySelector<HTMLProgressElement>('#progress-bar')!;
const errorEl = document.querySelector<HTMLParagraphElement>('#update-error')!;
const ignoreVersionBtn = document.querySelector<HTMLButtonElement>('#btn-ignore-version')!;
const closeBtn = document.querySelector<HTMLButtonElement>('#btn-update')!;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function render(state: UpdatePromptState): void {
  versionEl.textContent = `${formatVersion(state.currentVersion)} → ${formatVersion(state.version)}`;
  const notes = state.notes.trim();
  notesEl.textContent = notes.length > 0 ? notes : 'В этом обновлении — улучшения и исправления ошибок.';

  const busy = state.phase === 'downloading' || state.phase === 'installing';
  ignoreVersionBtn.hidden = !state.allowIgnoreVersion;
  ignoreVersionBtn.disabled = busy;
  closeBtn.disabled = busy;

  if (state.phase === 'downloading') {
    progressBox.hidden = false;
    progressLabel.textContent = 'Загрузка обновления…';
    if (state.total && state.total > 0) {
      const ratio = Math.min(100, Math.round((state.downloaded / state.total) * 100));
      progressBar.max = 100;
      progressBar.value = ratio;
      progressDetail.textContent = `${ratio}% (${formatBytes(state.downloaded)} / ${formatBytes(state.total)})`;
    } else {
      progressBar.removeAttribute('value');
      progressDetail.textContent = formatBytes(state.downloaded);
    }
  } else if (state.phase === 'installing') {
    progressBox.hidden = false;
    progressLabel.textContent = 'Проверка и установка обновления…';
    progressDetail.textContent = 'Приложение скоро перезапустится';
    progressBar.max = 100;
    progressBar.value = 100;
  } else {
    progressBox.hidden = true;
    progressDetail.textContent = '';
  }

  if (state.phase === 'error' && state.error) {
    errorEl.textContent = state.error;
    errorEl.hidden = false;
  } else {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
}

async function init(): Promise<void> {
  if (!tauri) {
    errorEl.textContent = 'Откройте окно обновления из меню питомца.';
    errorEl.hidden = false;
    ignoreVersionBtn.disabled = true;
    closeBtn.disabled = true;
    return;
  }

  void tauri.window
    .getCurrentWindow()
    .listen<UpdatePromptState>('update-state', ({ payload }) => {
      render(payload);
    })
    .catch(console.error);

  try {
    const state = await tauri.core.invoke<UpdatePromptState | null>('get_update_state');
    if (state) {
      render(state);
    } else {
      await tauri.core.invoke('dismiss_update');
    }
  } catch (error) {
    console.error('failed to load update state', error);
    errorEl.textContent = 'Не удалось загрузить данные об обновлении. Закройте окно и повторите попытку.';
    errorEl.hidden = false;
  }
}

// Русская сборка только сообщает о новой версии и не устанавливает обновления.
closeBtn.addEventListener('click', () => {
  if (!tauri || closeBtn.disabled) return;
  void tauri.core.invoke('dismiss_update').catch(console.error);
});

ignoreVersionBtn.addEventListener('click', () => {
  if (!tauri || ignoreVersionBtn.disabled) return;
  void tauri.core.invoke('ignore_current_update_version').catch(console.error);
});

void init();
