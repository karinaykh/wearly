import { Router } from "express";
import { generateJson, reasoningModel } from "../providers/gemini.ts";
import { style } from "../workflows/style.ts";
import { readFileSync } from "node:fs";
const P07 = readFileSync(new URL("../prompts/p07.md", import.meta.url), "utf8");

export const styleRouter = Router();
styleRouter.post("/", (req, res) => style(req.body, res, { model: reasoningModel(), generateJson }, P07));
