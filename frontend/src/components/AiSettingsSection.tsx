import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  DEFAULT_AI_SETTINGS,
  PROVIDERS,
  clearAiKey,
  loadAiSettings,
  saveAiSettings,
} from "../api/aiSettings";
import type { AiMode, AiSettings, ByokProvider } from "../api/aiSettings";

const MODES: { id: AiMode; label: string; hint: string }[] = [
  { id: "hosted", label: "Horizon Hosted", hint: "Works out of the box." },
  { id: "byok", label: "Bring Your Own Key", hint: "Use your own AI account." },
];

const field =
  "h-10 w-full min-w-0 rounded-control border border-border bg-bg px-3 text-[16px] text-text placeholder:text-tertiary focus:border-secondary focus:outline-none sm:text-[14px]";
const plainButton =
  "h-9 shrink-0 rounded-control border border-border px-3 text-[13px] font-medium text-text transition-colors duration-150 hover:bg-hover disabled:opacity-40";

export default function AiSettingsSection() {
  // saved = what Reflect will use. draft = what is on screen. saved is null while loading.
  const [saved, setSaved] = useState<AiSettings | null>(null);
  const [draft, setDraft] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    loadAiSettings()
      .catch(() => ({ ...DEFAULT_AI_SETTINGS }))
      .then((settings) => {
        if (cancelled) return;
        setSaved(settings);
        setDraft(settings);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function update(patch: Partial<AiSettings>) {
    setDraft((current) => ({ ...current, ...patch }));
    setStatus("");
    setError("");
  }

  function chooseProvider(provider: ByokProvider) {
    const same = saved?.provider === provider;
    update({ provider, apiKey: same ? saved.apiKey : "", model: same ? saved.model : "" });
    setShowKey(false);
  }

  async function persist(action: () => Promise<AiSettings>, message: string) {
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const next = await action();
      setSaved(next);
      setDraft(next);
      setShowKey(false);
      setStatus(message);
    } catch {
      setError("Couldn't save on this device. Unlock your vault or check browser storage, then try again.");
    } finally {
      setBusy(false);
    }
  }

  const dirty =
    saved !== null &&
    (draft.mode !== saved.mode ||
      draft.provider !== saved.provider ||
      draft.apiKey.trim() !== saved.apiKey ||
      draft.model.trim() !== saved.model);

  function handleSave(event: FormEvent) {
    event.preventDefault();
    if (busy || !dirty) return;
    void persist(() => saveAiSettings(draft), "Saved.");
  }

  const provider = PROVIDERS.find((item) => item.id === draft.provider);
  const savedProvider = PROVIDERS.find((item) => item.id === saved?.provider);
  const replacesKey = saved !== null && saved.apiKey !== "" && draft.provider !== saved.provider;

  return (
    <section className="mt-6 rounded-card border border-border bg-surface p-6">
      <div className="flex items-center gap-2">
        <Sparkles size={16} strokeWidth={1.75} className="text-secondary" />
        <h2 className="font-serif text-[1.35rem] leading-snug tracking-tight">AI &amp; Reflect</h2>
      </div>

      {saved === null ? (
        <p className="mt-4 text-[14px] text-secondary">Loading…</p>
      ) : (
        <form onSubmit={handleSave} className="mt-4 space-y-4 text-[14px] leading-relaxed text-secondary">
          <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="AI mode">
            {MODES.map((mode) => (
              <button
                key={mode.id}
                type="button"
                aria-pressed={draft.mode === mode.id}
                disabled={busy}
                onClick={() => update({ mode: mode.id })}
                className={
                  "rounded-control border p-3 text-left transition-colors duration-150 " +
                  (draft.mode === mode.id ? "border-secondary bg-selected" : "border-border hover:bg-hover")
                }
              >
                <span className="block font-medium text-text">{mode.label}</span>
                <span className="block text-[13px]">{mode.hint}</span>
              </button>
            ))}
          </div>

          {draft.mode === "byok" && (
            <div className="space-y-3">
              <label className="block">
                <span className="mb-1 block text-[13px] font-medium text-text">Provider</span>
                <select
                  value={draft.provider}
                  disabled={busy}
                  onChange={(event) => chooseProvider(event.target.value as ByokProvider)}
                  className={field}
                >
                  {PROVIDERS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>

              <div>
                <label htmlFor="ai-key" className="mb-1 block text-[13px] font-medium text-text">
                  API key
                </label>
                <div className="flex gap-2">
                  <input
                    id="ai-key"
                    type={showKey ? "text" : "password"}
                    value={draft.apiKey}
                    disabled={busy}
                    autoComplete="new-password"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={`Paste your ${provider?.label ?? ""} key`}
                    onChange={(event) => update({ apiKey: event.target.value })}
                    className={field}
                  />
                  <button type="button" onClick={() => setShowKey((on) => !on)} className={plainButton + " !h-10"}>
                    {showKey ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              <label className="block">
                <span className="mb-1 block text-[13px] font-medium text-text">Model (optional)</span>
                <input
                  type="text"
                  value={draft.model}
                  disabled={busy}
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={`Default: ${provider?.defaultModel ?? ""}`}
                  onChange={(event) => update({ model: event.target.value })}
                  className={field}
                />
              </label>

              {draft.apiKey.trim() === "" && (
                <p role="alert" className="text-[13px] text-alert">
                  No key entered. Reflect will refuse to run until you add one. It never falls back to Horizon Hosted.
                </p>
              )}
              {replacesKey && (
                <p className="text-[13px] text-alert">
                  Saving will replace your saved {savedProvider?.label} key. Only one key is kept.
                </p>
              )}
            </div>
          )}

          <p className="text-[13px]">
            Your key stays on this device and is only forwarded ephemerally when you tap Reflect. We never store or log
            it.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={busy || !dirty}
              className="h-9 rounded-control bg-text px-3.5 text-[13px] font-medium text-bg transition-opacity hover:opacity-85 disabled:opacity-40"
            >
              {busy ? "Saving…" : "Save"}
            </button>
            {saved.apiKey !== "" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void persist(() => clearAiKey(saved), "Key cleared. Reflect uses Horizon Hosted.")}
                className={plainButton}
              >
                Clear key
              </button>
            )}
            <span role="status" className="text-[13px]">
              {dirty ? "Unsaved changes." : status}
            </span>
          </div>

          {error && (
            <p role="alert" className="text-[13px] text-alert">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}