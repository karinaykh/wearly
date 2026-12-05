import { Router } from "express";
import { generateJson, reasoningModel } from "../providers/gemini.ts";
import { revise } from "../workflows/restyle.ts";
import { readFileSync } from "node:fs";
const P07 = readFileSync(new URL("../prompts/p07.md", import.meta.url), "utf8");

export const restyleRouter = Router();
restyleRouter.post("/", (req, res) => revise(req.body, res, { model: reasoningModel(), generateJson }, P07));
