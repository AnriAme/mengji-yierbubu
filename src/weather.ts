import type { CityInfo, WeatherCache, WeatherCurrent, WeatherDay, WeatherHour } from './mengjiApi';

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

export const WEATHER_TTL_MS = 15 * 60 * 1000;

interface GeoResult {
  name?: string;
  latitude?: number;
  longitude?: number;
  country?: string;
  admin1?: string;
}

interface GeoResponse {
  results?: GeoResult[];
}

interface ForecastResponse {
  timezone?: string;
  current?: {
    time?: string;
    temperature_2m?: number;
    relative_humidity_2m?: number;
    apparent_temperature?: number;
    is_day?: number;
    precipitation?: number;
    weather_code?: number;
    wind_speed_10m?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    weather_code?: number[];
    precipitation_probability?: Array<number | null>;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: Array<number | null>;
  };
}

function numberOr(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export async function searchCities(query: string, signal?: AbortSignal): Promise<CityInfo[]> {
  const name = query.trim();
  if (name.length < 2) return [];
  const url = `${GEOCODING_URL}?name=${encodeURIComponent(name)}&count=6&language=ru&format=json`;
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Geocoding HTTP ${response.status}`);
  const data = (await response.json()) as GeoResponse;
  return (data.results ?? [])
    .filter((item): item is GeoResult & { name: string; latitude: number; longitude: number } =>
      typeof item.name === 'string' && typeof item.latitude === 'number' && typeof item.longitude === 'number')
    .map((item) => ({
      name: item.name,
      country: item.country ?? null,
      admin1: item.admin1 ?? null,
      latitude: item.latitude,
      longitude: item.longitude,
    }));
}

export async function fetchWeather(city: CityInfo): Promise<WeatherCache> {
  const params = new URLSearchParams({
    latitude: String(city.latitude),
    longitude: String(city.longitude),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m',
    hourly: 'temperature_2m,weather_code,precipitation_probability',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'auto',
    forecast_days: '5',
    wind_speed_unit: 'kmh',
  });
  const response = await fetch(`${FORECAST_URL}?${params.toString()}`);
  if (!response.ok) throw new Error(`Forecast HTTP ${response.status}`);
  const data = (await response.json()) as ForecastResponse;
  const currentRaw = data.current ?? {};
  const current: WeatherCurrent = {
    temperature: numberOr(currentRaw.temperature_2m),
    apparentTemperature: numberOr(currentRaw.apparent_temperature),
    humidity: numberOr(currentRaw.relative_humidity_2m),
    weatherCode: numberOr(currentRaw.weather_code),
    windSpeed: numberOr(currentRaw.wind_speed_10m),
    isDay: Boolean(currentRaw.is_day),
    precipitation: numberOr(currentRaw.precipitation),
  };

  const dailyRaw = data.daily ?? {};
  const daily: WeatherDay[] = (dailyRaw.time ?? []).map((date, index) => ({
    date,
    weatherCode: numberOr(dailyRaw.weather_code?.[index]),
    tempMax: numberOr(dailyRaw.temperature_2m_max?.[index]),
    tempMin: numberOr(dailyRaw.temperature_2m_min?.[index]),
    precipitationProbability: optionalNumber(dailyRaw.precipitation_probability_max?.[index]),
  }));
  if (daily.length === 0) throw new Error('Forecast has no daily data');

  const hourlyRaw = data.hourly ?? {};
  const times = hourlyRaw.time ?? [];
  const currentHour = (currentRaw.time ?? '').slice(0, 13);
  let start = times.findIndex((time) => time.slice(0, 13) === currentHour);
  if (start < 0) start = 0;
  const hourly: WeatherHour[] = times.slice(start, start + 24).map((time, offset) => {
    const index = start + offset;
    return {
      time,
      temperature: numberOr(hourlyRaw.temperature_2m?.[index]),
      weatherCode: numberOr(hourlyRaw.weather_code?.[index]),
      precipitationProbability: optionalNumber(hourlyRaw.precipitation_probability?.[index]),
    };
  });

  return {
    city: { ...city },
    timezone: data.timezone ?? null,
    current,
    daily,
    hourly,
    fetchedAt: Date.now(),
  };
}

export function isWeatherStale(weather: WeatherCache | null | undefined): boolean {
  return !weather || Date.now() - weather.fetchedAt > WEATHER_TTL_MS;
}

export function citySubtitle(city: CityInfo): string {
  return [city.admin1, city.country].filter((part): part is string => Boolean(part && part.trim())).join(', ');
}
