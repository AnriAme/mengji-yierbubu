export interface VoiceSettings {
  enabled: boolean;
  tts: boolean;
  wakeWords: string[];
  inputDevice: string | null;
  widgetsOnStart: boolean;
}

export interface VoiceStatus {
  micReady: boolean;
  armed: boolean;
  partial: string;
  lastHeard: string;
  lastReply: string;
  error: string | null;
}

export interface VoiceTimerDto {
  id: number;
  label: string;
  minutes: number;
  endsAt: number;
  remainingSeconds: number;
}

export interface PendingPowerDto {
  action: string;
  minutes: number;
  stage: string;
  dueAt: number | null;
  remainingSeconds: number | null;
}

export interface VoiceHistoryEntry {
  at: number;
  heard: string;
  reply: string;
  command: string;
}

export interface VoiceWeatherDto {
  city: string;
  country: string;
  temperature: number;
  apparent: number;
  humidity: number;
  wind: number;
  precipitation: number;
  code: number;
  description: string;
  icon: string;
  fetchedAt: number;
}

export interface VoiceStateDto {
  appVersion: string;
  settings: VoiceSettings;
  status: VoiceStatus;
  timers: VoiceTimerDto[];
  pendingPower: PendingPowerDto | null;
  history: VoiceHistoryEntry[];
  weather: VoiceWeatherDto | null;
}

export function clockText(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return `${hours} ч ${String(minutes).padStart(2, '0')} мин`;
  if (minutes > 0) return `${minutes} мин ${String(rest).padStart(2, '0')} с`;
  return `${rest} с`;
}

export function formatTime(timestamp: number): string {
  if (!timestamp) return '';
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp));
}

export function formatDateTime(timestamp: number): string {
  if (!timestamp) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

export function formatTemperature(value: number): string {
  const rounded = Math.round(value);
  return `${rounded > 0 ? '+' : ''}${rounded}°`;
}

export function powerActionText(action: string): string {
  return action === 'restart' ? 'Перезагрузка' : 'Выключение';
}
