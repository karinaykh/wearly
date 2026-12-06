import { preference } from "../db/siteCloset";
/** Real forecast from Open-Meteo (no key, no account). Only the city name is sent. */
export interface Weather {
  city: string;
  temp: number;
  high: number;
  low: number;
  rainChance: number | null;
  label: string;
  /** One line for the stylist, e.g. "31°C now, 26–32°C today, rain likely (70%)". */
  summary: string;
}

const CITY_KEY = "wearly.city";
export const savedCity = () => localStorage.getItem(preference(CITY_KEY)) || "Singapore";

function describe(code: number): string {
  if (code === 0) return "clear";
  if (code <= 2) return "partly cloudy";
  if (code === 3) return "overcast";
  if (code <= 48) return "foggy";
  if (code <= 57) return "drizzle";
  if (code <= 67) return "rain";
  if (code <= 77) return "snow";
  if (code <= 82) return "showers";
  if (code <= 86) return "snow showers";
  return "thunderstorms";
}

export async function getWeather(city: string, signal?: AbortSignal): Promise<Weather> {
  const geo = await (
    await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`, { signal })
  ).json();
  const place = geo?.results?.[0];
  if (!place) throw new Error("city not found");
  const f = await (
    await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
        "&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
        "&timezone=auto&forecast_days=1",
      { signal },
    )
  ).json();
  const temp = Math.round(f.current.temperature_2m);
  const high = Math.round(f.daily.temperature_2m_max[0]);
  const low = Math.round(f.daily.temperature_2m_min[0]);
  const rainChance: number | null = f.daily.precipitation_probability_max?.[0] ?? null;
  const label = describe(f.current.weather_code);
  const rain = rainChance == null ? "" : rainChance >= 60 ? `, rain likely (${rainChance}%)` : rainChance >= 30 ? `, some chance of rain (${rainChance}%)` : "";
  localStorage.setItem(preference(CITY_KEY), place.name);
  return {
    city: place.name,
    temp,
    high,
    low,
    rainChance,
    label,
    summary: `${temp}°C and ${label} now, ${low}–${high}°C today${rain}`,
  };
}
