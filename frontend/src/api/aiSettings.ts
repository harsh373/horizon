import type { EncryptedPayload } from "../crypto/vaultCrypto";
import { decryptRecord, encryptRecord, onVaultCleared } from "../crypto/vaultSession";

export type ByokProvider = "groq" | "openai" | "anthropic" | "gemini";

export interface ProviderInfo {
  id: ByokProvider;
  label: string;
  // Shown as a hint in Settings. When the model box is empty, the server uses its own default.
  defaultModel: string;
}

export const PROVIDERS: readonly ProviderInfo[] = [
  { id: "groq", label: "Groq", defaultModel: "openai/gpt-oss-120b" },
  { id: "openai", label: "OpenAI", defaultModel: "gpt-4o-mini" },
  { id: "anthropic", label: "Anthropic", defaultModel: "claude-haiku-5-5" },
  { id: "gemini", label: "Gemini", defaultModel: "gemini-2.5-flash" },
];

export type AiMode = "hosted" | "byok";

export interface AiSettings {
  mode: AiMode;
  provider: ByokProvider;
  apiKey: string; // empty when no key is saved
  model: string; // empty means "use the provider's default"
}

export const DEFAULT_AI_SETTINGS: AiSettings = { mode: "hosted", provider: "groq", apiKey: "", model: "" };

// What Reflect will really use for one run.
export type ActiveEngine =
  | { kind: "hosted" }
  | { kind: "byok"; provider: ByokProvider; apiKey: string; model: string }
  // BYOK was chosen but there is no key. Reflect must refuse, never fall back to hosted.
  | { kind: "byok-missing-key" };

const STORAGE_KEY = "horizon.ai-settings.v1";
const KIND = "ai-settings";
const RECORD_ID = "this-device";

// Held in memory only while the vault is unlocked. Cleared the moment it locks.
let cached: AiSettings | null = null;
onVaultCleared(() => {
  cached = null;
});

function isProvider(value: unknown): value is ByokProvider {
  return typeof value === "string" && PROVIDERS.some((item) => item.id === value);
}

function parseSettings(value: unknown): AiSettings | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const mode = record["mode"];
  const provider = record["provider"];
  const apiKey = record["apiKey"];
  const model = record["model"];

  if (mode !== "hosted" && mode !== "byok") return null;
  if (!isProvider(provider) || typeof apiKey !== "string" || typeof model !== "string") return null;
  return { mode, provider, apiKey, model };
}

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(value: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    throw new Error("This browser won't let Horizon keep a key on this device.");
  }
}

export async function loadAiSettings(): Promise<AiSettings> {
  if (cached) return cached;

  const raw = readStored();
  if (!raw) return { ...DEFAULT_AI_SETTINGS };

  try {
    const payload = JSON.parse(raw) as EncryptedPayload;
    const value = await decryptRecord<unknown>(KIND, RECORD_ID, payload);
    const parsed = parseSettings(value);
    if (parsed) {
      cached = parsed;
      return parsed;
    }
  } catch {
    // Unreadable (a different account, a reset vault, a damaged value): treated as nothing saved.
  }
  return { ...DEFAULT_AI_SETTINGS };
}

export async function saveAiSettings(next: AiSettings): Promise<AiSettings> {
  const clean: AiSettings = {
    mode: next.mode,
    provider: next.provider,
    apiKey: next.apiKey.trim(),
    model: next.model.trim(),
  };
  const payload = await encryptRecord(KIND, RECORD_ID, clean);
  writeStored(JSON.stringify(payload));
  cached = clean;
  return clean;
}

// The "Clear key" button: the key is gone and Reflect goes back to the hosted engine.
export async function clearAiKey(current: AiSettings): Promise<AiSettings> {
  return saveAiSettings({ ...current, mode: "hosted", apiKey: "" });
}

export function activeEngine(settings: AiSettings): ActiveEngine {
  if (settings.mode === "hosted") return { kind: "hosted" };
  if (settings.apiKey === "") return { kind: "byok-missing-key" };
  return { kind: "byok", provider: settings.provider, apiKey: settings.apiKey, model: settings.model };
}

// The little badge on /reflect and the label saved inside each reflection.
export function engineLabel(engine: ActiveEngine): string {
  if (engine.kind === "hosted") return "GroqCloud";
  if (engine.kind === "byok-missing-key") return "BYOK · no key";
  const info = PROVIDERS.find((item) => item.id === engine.provider);
  return `BYOK · ${info?.label ?? engine.provider}`;
}