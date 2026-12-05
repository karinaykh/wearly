import { Router } from "express";
import { weather } from "../workflows/weather.ts";
export type { WeatherResponse } from "../workflows/weather.ts";

export const weatherRouter = Router();
weatherRouter.get("/", (req, res) => weather(req.query, res));
