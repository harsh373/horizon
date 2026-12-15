import type { Request, Response } from "express";
import { currentUserId } from "../config/userScope";
import { isIsoDate } from "../utility/isoDate";
import { ReflectProviderError, isProviderName, runReflection } from "../utility/reflectProvider";
import type { ByokConfig, ReflectEntry, ReflectInput } from "../utility/reflectProvider";

const MAX_DAYS = 14;
const MAX_TOTAL_CHARS = 15_000;
const MAX_QUESTION_CHARS = 500;
const BURST_WINDOW_MS = 4_000;

// BYOK values go straight into outgoing headers, so only plain printable characters are allowed.
const BYOK_KEY = /^[\x21-\x7e]{8,512}$/;
const BYOK_MODEL = /^[A-Za-z0-9._:/-]{1,100}$/;

// Double-click guard only. It lives in this process's memory, so it is per server instance
// (and on Vercel, per warm function). It stops accidental repeats; it is not abuse protection.
const lastRun = new Map<string, number>();

// The only place userId is read in the reflect path. Nothing after this point sees it.
function burstBlocked(): boolean {
  const userId = currentUserId();
  const now = Date.now();
  const last = lastRun.get(userId);
  if (last !== undefined && now - last < BURST_WINDOW_MS) return true;

  lastRun.set(userId, now);
  if (lastRun.size > 1_000) {
    for (const [key, at] of lastRun) {
      if (now - at >= BURST_WINDOW_MS) lastRun.delete(key);
    }
  }
  return false;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

function fail<T>(message: string): Parsed<T> {
  return { ok: false, message };
}

function parseInput(body: unknown): Parsed<ReflectInput> {
  if (typeof body !== "object" || body === null) return fail("Send { entries, question? }.");
  const raw = body as Record<string, unknown>;

  const list = raw["entries"];
  if (!Array.isArray(list) || list.length === 0) return fail("Pick at least one written day.");
  if (list.length > MAX_DAYS) return fail(`Pick at most ${MAX_DAYS} days.`);

  const entries: ReflectEntry[] = [];
  const seen = new Set<string>();
  let total = 0;

  for (const item of list) {
    if (typeof item !== "object" || item === null) return fail("Each entry needs a date and text.");
    const record = item as Record<string, unknown>;
    const date = record["date"];
    const text = record["text"];

    if (!isIsoDate(date)) return fail("Every entry needs a real date like 2026-12-14.");
    if (seen.has(date)) return fail("Each day can appear only once.");
    if (typeof text !== "string" || text.trim() === "") return fail("An entry has no text. Leave empty days out.");

    const clean = text.trim();
    seen.add(date);
    total += clean.length;
    // Only date and text are copied. Anything else the client sent is dropped here.
    entries.push({ date, text: clean });
  }

  if (total > MAX_TOTAL_CHARS) {
    return fail(`That is ${total} characters; the limit is ${MAX_TOTAL_CHARS}. Pick fewer days.`);
  }

  entries.sort((a, b) => (a.date < b.date ? -1 : 1));

  const rawQuestion = raw["question"];
  if (rawQuestion === undefined || rawQuestion === null) return { ok: true, value: { entries } };
  if (typeof rawQuestion !== "string") return fail("question must be text.");

  const question = rawQuestion.trim();
  if (question === "") return { ok: true, value: { entries } };
  if (question.length > MAX_QUESTION_CHARS) return fail(`Keep the question under ${MAX_QUESTION_CHARS} characters.`);
  return { ok: true, value: { entries, question } };
}

function headerOf(req: Request, name: string): string | undefined {
  const value = req.headers[name];
  const first = Array.isArray(value) ? value[0] : value;
  const trimmed = first?.trim();
  return trimmed ? trimmed : undefined;
}

// No BYOK headers means the hosted engine. Errors here never echo the key back.
function parseByok(req: Request): Parsed<ByokConfig | null> {
  const provider = headerOf(req, "x-byok-provider");
  const apiKey = headerOf(req, "x-byok-key");
  const model = headerOf(req, "x-byok-model");

  if (!provider && !apiKey) return { ok: true, value: null };
  if (!provider || !apiKey) return fail("Your own key needs both a provider and a key.");
  if (!isProviderName(provider)) return fail("Provider must be groq, openai, anthropic or gemini.");
  if (!BYOK_KEY.test(apiKey)) return fail("That API key doesn't look valid.");
  if (model !== undefined && !BYOK_MODEL.test(model)) return fail("That model name doesn't look valid.");

  return { ok: true, value: model ? { provider, apiKey, model } : { provider, apiKey } };
}

// POST /api/reflect  { entries: [{date, text}], question? }
// Headers for your own key: x-byok-provider, x-byok-key, x-byok-model (optional).
// Nothing is stored and nothing here is logged: not the entries, not the key, not the answer.
export async function reflect(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");

  const input = parseInput(req.body);
  if (!input.ok) {
    res.status(400).json({ message: input.message });
    return;
  }

  const byok = parseByok(req);
  if (!byok.ok) {
    res.status(400).json({ message: byok.message });
    return;
  }

  if (burstBlocked()) {
    res.setHeader("Retry-After", "4");
    res.status(429).json({ message: "One reflection at a time. Give it a few seconds.", code: "TOO_FAST" });
    return;
  }

  try {
    const run = await runReflection(input.value, byok.value);
    res.status(200).json({ reflection: run.result, provider: run.provider, model: run.model });
  } catch (error) {
    if (error instanceof ReflectProviderError) {
      res.status(error.status).json({ message: error.message, code: error.code });
      return;
    }
    // Deliberately not passed to the error handler or logged: it could carry request details.
    res.status(502).json({ message: "Reflection failed. Try again.", code: "REFLECT_FAILED" });
  }
}