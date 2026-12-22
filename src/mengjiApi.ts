export type PetId = 'yier' | 'bubu';

export interface PetDto {
  id: PetId;
  name: string;
  character: string;
  level: number;
  exp: number;
  expToNext: number;
  mood: number;
  satiety: number;
  health: number;
}

export interface WorkTask {
  id: string;
  title: string;
  minutes: number;
  startedAt: number;
  endsAt: number;
  status: 'active' | 'done' | 'cancelled';
  completedAt: number | null;
  rewardCoins: number;
  rewardExp: number;
}

export interface ShopItem {
  id: string;
  name: string;
  description: string;
  price: number;
  category: 'food' | 'drink' | 'medicine';
  icon: string;
  effectText: string;
  owned: number;
  affordable: boolean;
}

export interface CityInfo {
  name: string;
  country?: string | null;
  admin1?: string | null;
  latitude: number;
  longitude: number;
}

export interface WeatherCurrent {
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  weatherCode: number;
  windSpeed: number;
  isDay: boolean;
  precipitation: number;
}

export interface WeatherDay {
  date: string;
  weatherCode: number;
  tempMax: number;
  tempMin: number;
  precipitationProbability?: number | null;
}

export interface WeatherHour {
  time: string;
  temperature: number;
  weatherCode: number;
  precipitationProbability?: number | null;
}

export interface WeatherCache {
  city: CityInfo;
  timezone?: string | null;
  current: WeatherCurrent;
  daily: WeatherDay[];
  hourly: WeatherHour[];
  fetchedAt: number;
}

export interface CustomPetDto {
  id: string;
  name: string;
  addedAt: number;
}

export interface Stats {
  tasksCompleted: number;
  totalWorkMinutes: number;
  foodUsed: number;
  medsUsed: number;
  coinsEarned: number;
}

export interface MengjiState {
  appVersion: string;
  coins: number;
  activePet: PetId;
  pets: PetDto[];
  activeTask: WorkTask | null;
  taskHistory: WorkTask[];
  shop: ShopItem[];
  unlocked: Record<string, number>;
  stats: Stats;
  weather: WeatherCache | null;
  customPets: CustomPetDto[];
}

export interface UpdateCheckResult {
  status: 'upToDate' | 'available' | 'failed' | 'disabled';
  version?: string;
  message?: string;
}

interface TauriGlobal {
  core: {
    invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  };
  window: {
    getCurrentWindow(): {
      listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<() => void>;
    };
  };
}

export function tauriGlobal(): TauriGlobal | undefined {
  return (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
}

export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const api = tauriGlobal();
  if (!api) {
    throw new Error('Приложение запущено вне окна Mengji × YIERBUBU.');
  }
  return api.core.invoke<T>(command, args);
}

export async function listenEvent<T>(event: string, handler: (payload: T) => void): Promise<void> {
  try {
    await tauriGlobal()?.window.getCurrentWindow().listen<T>(event, ({ payload }) => handler(payload));
  } catch (error) {
    console.error(`failed to listen to ${event}`, error);
  }
}

export function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}
