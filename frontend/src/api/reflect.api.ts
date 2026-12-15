import axios from "axios";
import type { DayKey } from "../config/dates";
import type { EncryptedPayload } from "../crypto/vaultCrypto";
import { decryptRecord, encryptRecord } from "../crypto/vaultSession";
import { engineLabel } from "./aiSettings";
import type { ActiveEngine } from "./aiSettings";
import { api } from "./api";
import { fetchEntry } from "./journal.api";

// Same limits the server enforces, so the page can warn before anything is sent.
export const MAX_REFLECT_DAYS = 14;
export const MAX_REFLECT_CHARS = 15_000;
export const MAX_QUESTION_CHARS = 500;

const KIND = "reflection";
const REQUEST_TIMEOUT_MS = 60_000;

// The four lines the loading state walks through, in order.
export const PIPELINE_STEPS = [
  "Decrypting selected days locally…",
  "Stripping identity…",
  "Processing ephemerally…",
  "Re-encrypting insight…",
] as const;

export type PipelineStep = 0 | 1 | 2 | 3;
export type ReflectionMode = "single" | "weekly" | "custom";

export interface ReflectionEvidence {
  date: DayKey;
  excerpt: string;
}

export interface ReflectionResult {
  answer: string | null;
  pattern: string;
  evidence: ReflectionEvidence[];
  blind_spot: string;
  questions: string[];
}

// The only thing that ever leaves the browser for the AI: a date and the words written that day.
export interface ReflectEntry {
  date: DayKey;
  text: string;
}

// Everything needed to save a finished reflection, or to retry a save that failed.
export interface ReflectionDraft {
  id: string;
  rangeStart: DayKey;
  rangeEnd: DayKey;
  dayCount: number;
  mode: ReflectionMode;
  question: string | null;
  reflection: ReflectionResult;
  engine: string;
}

export interface SavedReflection extends ReflectionDraft {
  createdAt: string;
}

export interface ReflectRunResult {
  draft: ReflectionDraft;
  // null means the answer arrived but saving failed. Show it, and offer saveReflection(draft) again.
  saved: SavedReflection | null;
}

// A failure that is safe to show. It never carries a key, a header or journal text.
export class ReflectError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ReflectError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Only the two fields the journal editor shows count as writing.
export function writingOf(fields: { whatIDidToday: string; dailySummary: string }): string {
  return [fields.whatIDidToday, fields.dailySummary]
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join("\n\n");
}

// ---------- Reading what the server sends back ----------

function parseResult(value: unknown): ReflectionResult | null {
  if (!isRecord(value)) return null;
  const pattern = value["pattern"];
  const blindSpot = value["blind_spot"];
  const rawAnswer = value["answer"];
  const evidence = value["evidence"];
  const questions = value["questions"];

  if (typeof pattern !== "string" || typeof blindSpot !== "string") return null;
  if (rawAnswer !== undefined && rawAnswer !== null && typeof rawAnswer !== "string") return null;
  if (!Array.isArray(evidence) || !Array.isArray(questions)) return null;

  const parsedEvidence: ReflectionEvidence[] = [];
  for (const item of evidence) {
    if (!isRecord(item)) continue;
    const date = item["date"];
    const excerpt = item["excerpt"];
    if (typeof date === "string" && typeof excerpt === "string") parsedEvidence.push({ date, excerpt });
  }

  return {
    answer: typeof rawAnswer === "string" ? rawAnswer : null,
    pattern,
    evidence: parsedEvidence,
    blind_spot: blindSpot,
    questions: questions.filter((item): item is string => typeof item === "string"),
  };
}

interface ReflectionValue {
  question: string | null;
  reflection: ReflectionResult;
  engine: string;
}

function parseValue(value: unknown): ReflectionValue | null {
  if (!isRecord(value)) return null;
  const rawQuestion = value["question"];
  const engine = value["engine"];
  const reflection = parseResult(value["reflection"]);
  if (typeof engine !== "string" || !reflection) return null;
  return { question: typeof rawQuestion === "string" ? rawQuestion : null, reflection, engine };
}

function toReflectError(error: unknown): ReflectError {
  if (axios.isAxiosError(error)) {
    if (error.code === "ERR_CANCELED") return new ReflectError("CANCELED", "Cancelled.");

    const data: unknown = error.response?.data;
    if (isRecord(data) && typeof data["message"] === "string") {
      const code = typeof data["code"] === "string" ? data["code"] : "FAILED";
      return new ReflectError(code, data["message"]);
    }
    if (!error.response) {
      return new ReflectError("NETWORK", "Couldn't reach Horizon. Check your connection and try again.");
    }
  }
  return new ReflectError("FAILED", "Reflection failed. Try again.");
}

// ---------- Running a reflection ----------

// Fetches and decrypts the chosen days, right now, so the text is exactly what is saved.
// Days with no writing are left out. The result holds a date and text and nothing else.
export async function gatherEntries(days: DayKey[]): Promise<ReflectEntry[]> {
  const entries = await Promise.all(
    days.map(async (date) => {
      const entry = await fetchEntry(date);
      return { date, text: entry ? writingOf(entry) : "" };
    }),
  );
  return entries.filter((entry) => entry.text !== "").sort((a, b) => (a.date < b.date ? -1 : 1));
}

type LiveEngine = Exclude<ActiveEngine, { kind: "byok-missing-key" }>;

async function requestReflection(
  entries: ReflectEntry[],
  question: string | undefined,
  engine: LiveEngine,
  signal: AbortSignal | undefined,
): Promise<ReflectionResult> {
  // The key rides in headers for this one request. The server forwards it and forgets it.
  const headers: Record<string, string> = {};
  if (engine.kind === "byok") {
    headers["x-byok-provider"] = engine.provider;
    headers["x-byok-key"] = engine.apiKey;
    if (engine.model !== "") headers["x-byok-model"] = engine.model;
  }

  try {
    const { data } = await api.post<{ reflection: unknown }>(
      "/reflect",
      question ? { entries, question } : { entries },
      { headers, timeout: REQUEST_TIMEOUT_MS, signal },
    );
    const result = parseResult(data.reflection);
    if (!result) throw new ReflectError("MALFORMED_OUTPUT", "The answer came back in a shape Horizon can't read. Try again.");
    return result;
  } catch (error) {
    // Never rethrow the raw axios error: it holds the request headers, and so the key.
    throw error instanceof ReflectError ? error : toReflectError(error);
  }
}

export interface ReflectRunParams {
  days: DayKey[];
  mode: ReflectionMode;
  question?: string;
  engine: ActiveEngine;
  onStep?: (step: PipelineStep) => void;
  signal?: AbortSignal;
}

export async function reflectOnDays(params: ReflectRunParams): Promise<ReflectRunResult> {
  const { mode, engine, onStep, signal } = params;

  if (engine.kind === "byok-missing-key") {
    throw new ReflectError("NO_KEY", "Add your API key in Settings, or switch back to Horizon Hosted.");
  }

  const days = Array.from(new Set(params.days));
  if (days.length === 0) throw new ReflectError("NO_DAYS", "Pick at least one written day.");
  if (days.length > MAX_REFLECT_DAYS) {
    throw new ReflectError("TOO_MANY_DAYS", `Pick at most ${MAX_REFLECT_DAYS} days.`);
  }
  if (mode === "single" && days.length !== 1) {
    throw new ReflectError("BAD_MODE", "A single-day reflection covers exactly one day.");
  }

  const trimmedQuestion = params.question?.trim() ?? "";
  if (trimmedQuestion.length > MAX_QUESTION_CHARS) {
    throw new ReflectError("QUESTION_TOO_LONG", `Keep the question under ${MAX_QUESTION_CHARS} characters.`);
  }
  const question = trimmedQuestion === "" ? undefined : trimmedQuestion;

  // 1. Decrypt the selected days, in memory, on this device.
  onStep?.(0);
  let entries: ReflectEntry[];
  try {
    entries = await gatherEntries(days);
  } catch {
    throw new ReflectError("READ_FAILED", "Couldn't read one of the selected days. Try again.");
  }

  // 2. Strip identity: what is built here is only { date, text }, plus the optional question.
  onStep?.(1);
  const first = entries[0];
  const last = entries[entries.length - 1];
  if (!first || !last) throw new ReflectError("NO_TEXT", "None of the selected days have any writing.");

  const total = entries.reduce((sum, entry) => sum + entry.text.length, 0);
  if (total > MAX_REFLECT_CHARS) {
    throw new ReflectError(
      "TOO_LONG",
      `That is ${total.toLocaleString()} characters and Reflect takes up to ${MAX_REFLECT_CHARS.toLocaleString()}. Pick fewer days.`,
    );
  }

  // 3. Send it, wait for the answer.
  onStep?.(2);
  const reflection = await requestReflection(entries, question, engine, signal);

  // 4. Encrypt the answer on this device and save the ciphertext.
  onStep?.(3);
  const draft: ReflectionDraft = {
    id: crypto.randomUUID(),
    rangeStart: first.date,
    rangeEnd: last.date,
    dayCount: entries.length,
    mode,
    question: question ?? null,
    reflection,
    engine: engineLabel(engine),
  };

  try {
    return { draft, saved: await saveReflection(draft) };
  } catch {
    return { draft, saved: null };
  }
}

// ---------- Saved reflections (encrypted on the way in, decrypted on the way out) ----------

// Safe to call again for the same draft: the server treats the same id as the same reflection.
export async function saveReflection(draft: ReflectionDraft): Promise<SavedReflection> {
  const value: ReflectionValue = { question: draft.question, reflection: draft.reflection, engine: draft.engine };
  const payload = await encryptRecord(KIND, draft.id, value);

  const { data } = await api.post<{ reflection: { id: string; createdAt: string } }>("/reflections", {
    recordId: draft.id,
    rangeStart: draft.rangeStart,
    rangeEnd: draft.rangeEnd,
    dayCount: draft.dayCount,
    mode: draft.mode,
    payload,
  });
  return { ...draft, createdAt: data.reflection.createdAt };
}

interface RawReflection {
  id: string;
  rangeStart: DayKey;
  rangeEnd: DayKey;
  dayCount: number;
  mode: ReflectionMode;
  payload: EncryptedPayload;
  createdAt: string;
}

// Newest first. A damaged record is skipped so it can't hide the rest of the history.
export async function fetchReflections(): Promise<SavedReflection[]> {
  const { data } = await api.get<{ reflections: RawReflection[] }>("/reflections");

  const decoded = await Promise.all(
    data.reflections.map(async (raw): Promise<SavedReflection | null> => {
      try {
        const value = parseValue(await decryptRecord<unknown>(KIND, raw.id, raw.payload));
        if (!value) return null;
        return {
          id: raw.id,
          rangeStart: raw.rangeStart,
          rangeEnd: raw.rangeEnd,
          dayCount: raw.dayCount,
          mode: raw.mode,
          createdAt: raw.createdAt,
          question: value.question,
          reflection: value.reflection,
          engine: value.engine,
        };
      } catch {
        return null;
      }
    }),
  );
  return decoded.filter((item): item is SavedReflection => item !== null);
}

export async function deleteReflection(id: string): Promise<void> {
  await api.delete(`/reflections/${id}`);
}

// For the per-day button: the newest saved single-day reflection for that date, if there is one.
// Expects the list as fetchReflections returns it (newest first).
export function latestSingleFor(reflections: SavedReflection[], day: DayKey): SavedReflection | null {
  return reflections.find((item) => item.mode === "single" && item.rangeStart === day) ?? null;
}