import { Router, type Request, type Response } from "express";
import type { ApiError } from "../../shared/contracts.ts";

/**
 * GET /api/weather?city=Singapore&date=YYYY-MM-DD  (date optional, default today, up to 7 days ahead)
 * `weather` drops straight into StyleRequest.brief.weather. Mirror this type in shared/contracts.ts.
 */
export interface WeatherResponse {
  weather: { summary: string; source: "live" };
  city: string;
  country: string | null;
  date: string;
  details: {
    condition: string;
    highC: number;
    lowC: number;
    feelsLikeHighC: number;
    rainChancePct: number | null;
    humidityPct: number | null; // current reading, today only
    windKmh: number | null;
  };
  attribution: string;
}

const WMO: Array<[number[], string]> = [
  [[0], "clear sky"],
  [[1, 2], "partly cloudy"],
  [[3], "overcast"],
  [[45, 48], "foggy"],
  [[51, 53, 55, 56, 57], "drizzle"],
  [[61, 63, 66], "rain"],
  [[65, 67], "heavy rain"],
  [[71, 73, 75, 77, 85, 86], "snow"],
  [[80, 81], "rain showers"],
  [[82], "heavy rain showers"],
  [[95, 96, 99], "thunderstorms"],
];
const condition = (code: number) => WMO.find(([codes]) => codes.includes(code))?.[1] ?? "mixed conditions";

function fail(res: Response, status: number, code: string, message: string, retryable = false) {
  const body: ApiError = { code, message, retryable };
  res.status(status).json(body);
}

async function getJson(url: string): Promise<any> {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`weather upstream ${r.status}`);
  return r.json();
}

const cache = new Map<string, { at: number; body: WeatherResponse }>();
const TTL_MS = 10 * 60 * 1000;

export const weatherRouter = Router();

weatherRouter.get("/", async (req: Request, res: Response) => {
  const city = typeof req.query.city === "string" ? req.query.city.trim().slice(0, 80) : "";
  const dateQ = typeof req.query.date === "string" ? req.query.date.trim() : "";
  if (!city || !/^[\p{L}\p{M} .,'-]+$/u.test(city)) return fail(res, 400, "invalid_request", "Give a city name.");
  if (dateQ && !/^\d{4}-\d{2}-\d{2}$/.test(dateQ)) return fail(res, 400, "invalid_request", "Use a date like 2026-12-05.");

  const key = `${city.toLowerCase()}|${dateQ}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return res.json(hit.body);

  const started = Date.now();
  try {
    const geo = await getJson(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`,
    );
    const place = geo?.results?.[0];
    if (!place) return fail(res, 404, "city_not_found", "Couldn't find that city. Type the weather in instead.");

    const fc = await getJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&timezone=auto&forecast_days=8` +
        `&current=relative_humidity_2m` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,precipitation_probability_max,wind_speed_10m_max`,
    );
    const days: string[] = fc?.daily?.time ?? [];
    const i = dateQ ? days.indexOf(dateQ) : 0;
    if (i < 0 || days.length === 0) {
      return fail(res, 404, "date_out_of_range", "No forecast for that date yet. Type the weather in instead.");
    }
    const d = fc.daily;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
    const details: WeatherResponse["details"] = {
      condition: condition(d.weather_code[i]),
      highC: Math.round(d.temperature_2m_max[i]),
      lowC: Math.round(d.temperature_2m_min[i]),
      feelsLikeHighC: Math.round(d.apparent_temperature_max[i]),
      rainChancePct: num(d.precipitation_probability_max?.[i]),
      humidityPct: i === 0 ? num(fc.current?.relative_humidity_2m) : null,
      windKmh: num(d.wind_speed_10m_max?.[i]),
    };
    const bits = [
      `${details.condition[0].toUpperCase()}${details.condition.slice(1)}`,
      `high ${details.highC}°C (feels like ${details.feelsLikeHighC}°C), low ${details.lowC}°C`,
      details.rainChancePct !== null ? `${details.rainChancePct}% chance of rain` : null,
      details.humidityPct !== null ? `humidity ${details.humidityPct}%` : null,
    ].filter(Boolean);
    const body: WeatherResponse = {
      weather: { summary: `${bits.join(", ")}. Forecast for ${place.name} on ${days[i]}.`, source: "live" },
      city: place.name,
      country: place.country ?? null,
      date: days[i],
      details,
      attribution: "Weather data by Open-Meteo.com",
    };
    cache.set(key, { at: Date.now(), body });
    console.log(`[weather] elapsedMs=${Date.now() - started} outcome=ok`);
    res.json(body);
  } catch {
    console.log(`[weather] elapsedMs=${Date.now() - started} outcome=error`);
    fail(res, 502, "weather_unavailable", "Couldn't get the forecast just now. Type the weather in instead.", true);
  }
});
