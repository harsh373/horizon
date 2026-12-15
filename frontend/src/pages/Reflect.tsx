import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { DEFAULT_AI_SETTINGS, activeEngine, engineLabel, loadAiSettings } from "../api/aiSettings";
import type { AiSettings } from "../api/aiSettings";
import { fetchArchivePage, fetchEntry } from "../api/journal.api";
import type { ArchiveEntry } from "../api/journal.api";
import {
  MAX_QUESTION_CHARS,
  MAX_REFLECT_CHARS,
  MAX_REFLECT_DAYS,
  PIPELINE_STEPS,
  ReflectError,
  deleteReflection,
  fetchReflections,
  latestSingleFor,
  reflectOnDays,
  saveReflection,
  writingOf,
} from "../api/reflect.api";
import type { ReflectRunResult, ReflectionMode, SavedReflection } from "../api/reflect.api";
import ReflectShell from "../components/ReflectShell";
import ReflectionCard, { shortDay } from "../components/ReflectionCard";
import { addDays, formatLongDate, getJournalToday, parseDayKey } from "../config/dates";
import type { DayKey } from "../config/dates";

type Tab = "weekly" | "custom";
type LoadState = "loading" | "ready" | "error";

const STEP_PACE_MS = 420;
const PAST_SHOWN = 4;
const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const monthOnly = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });

interface WrittenDay {
  date: DayKey;
  text: string;
  preview: string;
}

function toWritten(entries: ArchiveEntry[]): WrittenDay[] {
  const out: WrittenDay[] = [];
  for (const entry of entries) {
    const text = writingOf(entry);
    if (text === "") continue;
    const preview = (entry.whatIDidToday.trim() || entry.dailySummary.trim()).replace(/\s+/g, " ").slice(0, 140);
    out.push({ date: entry.date, text, preview });
  }
  return out;
}

function mergeDays(current: WrittenDay[], more: WrittenDay[]): WrittenDay[] {
  const seen = new Set(current.map((day) => day.date));
  return [...current, ...more.filter((day) => !seen.has(day.date))];
}

const pad = (n: number): string => String(n).padStart(2, "0");

function dayKeyOf(year: number, month: number, day: number): DayKey {
  return `${year}-${pad(month)}-${pad(day)}` as DayKey;
}

// The cells of one month, Sunday first. null = an empty slot before the 1st.
function monthCells(year: number, month: number): (DayKey | null)[] {
  const lead = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (DayKey | null)[] = [];
  for (let i = 0; i < lead; i += 1) cells.push(null);
  for (let d = 1; d <= count; d += 1) cells.push(dayKeyOf(year, month, d));
  return cells;
}

export default function Reflect() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();

  // /reflect?date=YYYY-MM-DD is the single-day mode, opened from a day's Reflect button.
  const rawDate = params.get("date");
  const dateParam: DayKey | null = rawDate && parseDayKey(rawDate) ? rawDate : null;
  const autoRunWanted = (location.state as { autoRun?: boolean } | null)?.autoRun === true;

  const today = getJournalToday();
  const todayParts = parseDayKey(today);

  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [tab, setTab] = useState<Tab>("weekly");
  const [days, setDays] = useState<WrittenDay[]>([]);
  const [cursor, setCursor] = useState<DayKey | null>(null);
  const [daysState, setDaysState] = useState<LoadState>("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [picked, setPicked] = useState<Set<DayKey>>(new Set());
  const [view, setView] = useState({
    year: todayParts?.year ?? new Date().getFullYear(),
    month: todayParts?.month ?? new Date().getMonth() + 1,
  });
  const [single, setSingle] = useState<{ state: LoadState; day: WrittenDay | null }>({ state: "loading", day: null });
  const [question, setQuestion] = useState("");

  const [history, setHistory] = useState<SavedReflection[]>([]);
  const [historyState, setHistoryState] = useState<LoadState>("loading");
  const [outcome, setOutcome] = useState<ReflectRunResult | null>(null);
  const [running, setRunning] = useState(false);
  const [shown, setShown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);

  const runningRef = useRef(false);
  const reachedRef = useRef(0);
  const autoRanRef = useRef(false);

  const engine = activeEngine(settings);

  // ---- loading what the page needs ---------------------------------------------------------

  useEffect(() => {
    void loadAiSettings()
      .then(setSettings)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setDaysState("loading");
    setMoreFailed(false);
    fetchArchivePage(null)
      .then(({ entries, nextCursor }) => {
        if (cancelled) return;
        setDays(toWritten(entries));
        setCursor(nextCursor);
        setDaysState("ready");
      })
      .catch(() => {
        if (!cancelled) setDaysState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    let cancelled = false;
    fetchReflections()
      .then((list) => {
        if (cancelled) return;
        setHistory(list);
        setHistoryState("ready");
      })
      .catch(() => {
        if (!cancelled) setHistoryState("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!dateParam) return;
    let cancelled = false;
    setSingle({ state: "loading", day: null });
    fetchEntry(dateParam)
      .then((entry) => {
        if (cancelled) return;
        const text = entry ? writingOf(entry) : "";
        setSingle({ state: "ready", day: text ? { date: dateParam, text, preview: "" } : null });
      })
      .catch(() => {
        if (!cancelled) setSingle({ state: "error", day: null });
      });
    return () => {
      cancelled = true;
    };
  }, [dateParam]);

  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchArchivePage(cursor);
      setDays((current) => mergeDays(current, toWritten(page.entries)));
      setCursor(page.nextCursor);
    } catch {
      setMoreFailed(true); // stop auto-loading; changing the month or reloading tries again
    } finally {
      setLoadingMore(false);
    }
  }

  // Browsing the calendar back past the oldest day we have loaded pulls in the next page by itself.
  useEffect(() => {
    if (tab !== "custom" || dateParam || daysState !== "ready" || !cursor || loadingMore || moreFailed) return;
    const monthStart = dayKeyOf(view.year, view.month, 1);
    const oldest = days.reduce<string | null>((min, day) => (min === null || day.date < min ? day.date : min), null);
    if (oldest === null || monthStart < oldest) void loadMore();
  }, [tab, dateParam, daysState, cursor, loadingMore, moreFailed, view, days]);

  // ---- what is selected --------------------------------------------------------------------

  const weekStart = addDays(today, -6);
  const weeklyDays = useMemo(
    () => days.filter((day) => day.date >= weekStart && day.date <= today),
    [days, weekStart, today],
  );
  const written = useMemo(() => new Map(days.map((day) => [day.date, day] as const)), [days]);

  const mode: ReflectionMode = dateParam ? "single" : tab;
  const selected = useMemo<WrittenDay[]>(() => {
    if (dateParam) return single.day ? [single.day] : [];
    if (tab === "weekly") return weeklyDays;
    return days.filter((day) => picked.has(day.date));
  }, [dateParam, single.day, tab, weeklyDays, days, picked]);

  const chars = selected.reduce((sum, day) => sum + day.text.length, 0);
  const overBudget = chars > MAX_REFLECT_CHARS;
  const nearLimit = chars > MAX_REFLECT_CHARS * 0.8;
  const needsKey = engine.kind === "byok-missing-key";
  const canRun = !running && selected.length > 0 && !overBudget && !needsKey;

  const existing = dateParam ? latestSingleFor(history, dateParam) : null;
  const card: ReflectRunResult | null = outcome ?? (existing ? { draft: existing, saved: existing } : null);
  const savedId = card?.saved?.id ?? null;
  const pastItems = history.filter((item) => item.id !== card?.draft.id).slice(0, PAST_SHOWN);
  // Hidden while a reflection is unsaved: leaving the page would lose it.
  const showAllLink = history.length > PAST_SHOWN && !(card && !card.saved);

  const cells = useMemo(() => monthCells(view.year, view.month), [view]);
  const todayIndex = (todayParts?.year ?? view.year) * 12 + (todayParts?.month ?? view.month);
  const atCurrentMonth = view.year * 12 + view.month >= todayIndex;

  function chooseTab(next: Tab) {
    if (next === "custom" && picked.size === 0) setPicked(new Set(weeklyDays.map((day) => day.date)));
    setTab(next);
  }

  function toggleDay(date: DayKey) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(date)) next.delete(date);
      else if (next.size < MAX_REFLECT_DAYS) next.add(date);
      return next;
    });
  }

  function shiftMonth(delta: number) {
    setMoreFailed(false);
    setView((current) => {
      const index = current.year * 12 + (current.month - 1) + delta;
      return { year: Math.floor(index / 12), month: (index % 12) + 1 };
    });
  }

  // ---- running it --------------------------------------------------------------------------

  async function run(daysToRun: DayKey[], runMode: ReflectionMode, asked: string) {
    if (runningRef.current) return;
    runningRef.current = true;
    reachedRef.current = 0;
    setShown(0);
    setRunning(true);
    setError(null);
    setOutcome(null);

    try {
      const fresh = await loadAiSettings();
      setSettings(fresh);
      const out = await reflectOnDays({
        days: daysToRun,
        mode: runMode,
        question: asked,
        engine: activeEngine(fresh),
        onStep: (step) => {
          reachedRef.current = step;
        },
      });
      setOutcome(out);
      const saved = out.saved;
      if (saved) setHistory((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
    } catch (err) {
      setError(err instanceof ReflectError ? err.message : "Reflection failed. Try again.");
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }
  const runRef = useRef(run);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canRun) return;
    void run(
      selected.map((day) => day.date),
      mode,
      question,
    );
  }

  // The loading steps are real, but the first two finish in a blink. This walks the display
  // forward one star at a time so you can actually read them. The result never waits for it.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setShown((current) => (current < reachedRef.current ? current + 1 : current)), STEP_PACE_MS);
    return () => window.clearInterval(id);
  }, [running]);

  // Opened from a day's Reflect button: run once. The flag is cleared first, because browsers keep
  // router state across a refresh, and a refresh must never start the AI again.
  useEffect(() => {
    if (!dateParam || !autoRunWanted || autoRanRef.current) return;
    if (historyState === "loading" || single.state === "loading") return;
    autoRanRef.current = true;
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    if (single.day && latestSingleFor(history, dateParam) === null) {
      void runRef.current([dateParam], "single", "");
    }
  }, [dateParam, autoRunWanted, historyState, single, history, navigate, location.pathname, location.search]);

  // ---- saved reflections -------------------------------------------------------------------

  async function remove(id: string) {
    try {
      await deleteReflection(id);
      setHistory((current) => current.filter((item) => item.id !== id));
      setOutcome((current) => (current?.saved?.id === id ? null : current));
    } catch {
      setError("Couldn't delete that reflection. Try again.");
    }
  }

  async function retrySave() {
    const current = outcome;
    if (!current || current.saved || retrying) return;
    setRetrying(true);
    try {
      const saved = await saveReflection(current.draft);
      setOutcome({ draft: current.draft, saved });
      setHistory((list) => [saved, ...list.filter((item) => item.id !== saved.id)]);
    } catch {
      setError("Still couldn't save. Your reflection is on screen; try again in a moment.");
    } finally {
      setRetrying(false);
    }
  }

  // ---- render ------------------------------------------------------------------------------

  const placeholder = dateParam
    ? "Ask something specific about this day… (optional)"
    : "Ask something specific across these days… (optional)";

  return (
    <ReflectShell>
      <header className="r-head r-in">
        <div>
          <p className="r-eyebrow">Horizon</p>
          <h1 className="r-title">Reflect</h1>
          <p className="r-sub">A sharp, private read of what you actually wrote. It runs only when you ask.</p>
        </div>
        <Link
          to="/settings"
          title="Change the engine in Settings"
          className={"r-engine" + (needsKey ? " is-warn" : "")}
        >
          <i aria-hidden="true" />
          {engineLabel(engine)}
        </Link>
      </header>

      <form className="r-glass r-in mt-6 p-5 sm:p-6" style={{ "--d": "80ms" } as CSSProperties} onSubmit={submit}>
        {dateParam ? (
          <div>
            <p className="r-eyebrow">Single day</p>
            <p className="r-line mt-1.5">
              <strong>{formatLongDate(dateParam)}</strong>
              {" · "}
              {single.state === "loading"
                ? "reading…"
                : single.state === "error"
                  ? "couldn't be read"
                  : single.day
                    ? `${chars.toLocaleString()} characters`
                    : "nothing written"}
            </p>
            <p className="mt-2">
              <Link to="/reflect" className="r-link">
                Reflect on a week instead
              </Link>
            </p>
          </div>
        ) : (
          <div>
            <div className="r-seg" role="group" aria-label="Which days">
              <button type="button" aria-pressed={tab === "weekly"} className={tab === "weekly" ? "is-on" : ""} onClick={() => chooseTab("weekly")}>
                Weekly
              </button>
              <button type="button" aria-pressed={tab === "custom"} className={tab === "custom" ? "is-on" : ""} onClick={() => chooseTab("custom")}>
                Custom
              </button>
            </div>

            {daysState === "loading" && <p className="r-line mt-4">Reading your days…</p>}
            {daysState === "error" && (
              <p className="r-line mt-4">
                Couldn&apos;t load your days.{" "}
                <button type="button" className="r-link" onClick={() => setReloadKey((key) => key + 1)}>
                  Try again
                </button>
              </p>
            )}

            {daysState === "ready" && tab === "weekly" && (
              <p className="r-line mt-4">
                {weeklyDays.length === 0 ? (
                  "Nothing written in the last 7 days. Try Custom to pick older days."
                ) : (
                  <>
                    <strong>
                      {weeklyDays.length} written {weeklyDays.length === 1 ? "day" : "days"}
                    </strong>
                    {" · "}
                    {shortDay(weekStart)} – {shortDay(today)}
                  </>
                )}
              </p>
            )}

            {daysState === "ready" && tab === "custom" && (
              <div className="r-cal">
                <div className="r-cal-head">
                  <span className="r-cal-title" aria-live="polite">
                    <b>{monthOnly.format(new Date(Date.UTC(view.year, view.month - 1, 1)))}</b> {view.year}
                  </span>
                  <span className="r-cal-navs">
                    <button type="button" className="r-cal-nav" aria-label="Previous month" onClick={() => shiftMonth(-1)}>
                      <ChevronLeft size={15} strokeWidth={1.9} />
                    </button>
                    <button type="button" className="r-cal-nav" aria-label="Next month" disabled={atCurrentMonth} onClick={() => shiftMonth(1)}>
                      <ChevronRight size={15} strokeWidth={1.9} />
                    </button>
                  </span>
                </div>

                <div className="r-cal-grid r-cal-week" aria-hidden="true">
                  {WEEKDAYS.map((name, index) => (
                    <span key={index}>{name}</span>
                  ))}
                </div>

                <div className="r-cal-grid" role="group" aria-label="Pick days to reflect on">
                  {cells.map((key, index) => {
                    if (key === null) return <span key={`blank-${index}`} />;
                    const entry = written.get(key);
                    const on = picked.has(key);
                    const disabled = key > today || !entry || (!on && picked.size >= MAX_REFLECT_DAYS);
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={disabled}
                        aria-pressed={on}
                        aria-label={`${formatLongDate(key)}${entry ? "" : ", nothing written"}`}
                        title={entry?.preview || undefined}
                        onClick={() => toggleDay(key)}
                        className={"r-cal-day" + (entry ? " has" : "") + (on ? " is-on" : "") + (key === today ? " is-today" : "")}
                      >
                        {Number(key.slice(8))}
                      </button>
                    );
                  })}
                </div>

                <div className="r-cal-foot">
                  <span>
                    <strong>{picked.size}</strong> of {MAX_REFLECT_DAYS} picked
                  </span>
                  <span className="flex items-center gap-3">
                    <button type="button" className="r-link" onClick={() => setPicked(new Set(weeklyDays.map((day) => day.date)))}>
                      Last 7 days
                    </button>
                    <button type="button" className="r-link" disabled={picked.size === 0} onClick={() => setPicked(new Set())}>
                      Clear
                    </button>
                  </span>
                </div>
                {loadingMore && <p className="r-cal-more">Loading older days…</p>}
              </div>
            )}
          </div>
        )}

        <div className="r-field mt-5">
          <input
            value={question}
            maxLength={MAX_QUESTION_CHARS}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder={placeholder}
            aria-label="Ask Horizon a specific question (optional)"
            enterKeyHint="go"
          />
        </div>

        {needsKey && (
          <p className="r-error mt-3">
            You chose your own key, but none is saved.{" "}
            <Link to="/settings" className="r-link">
              Open Settings
            </Link>
          </p>
        )}

        <details className="r-note mt-4">
          <summary>How your privacy is handled</summary>
          <p>
            Your vault stays E2EE at rest. Only the text of the days you select is decrypted locally, stripped of
            your identity, and processed ephemerally. Your reflection is re-encrypted on your device. The text does
            travel through Horizon&apos;s server to the AI provider (Groq, or your own provider) to be read.
          </p>
        </details>

        <div className="r-actions">
          <span className={"r-meter" + (overBudget ? " is-over" : nearLimit ? " is-warn" : "")}>
            {selected.length > 0 && `${chars.toLocaleString()} / ${MAX_REFLECT_CHARS.toLocaleString()} characters`}
            {overBudget && " · too long, pick fewer days"}
          </span>
          <button type="submit" disabled={!canRun} className="r-btn r-btn--primary">
            <Sparkles size={15} strokeWidth={1.9} aria-hidden="true" />
            {running ? "Reflecting…" : existing && !outcome ? "Reflect again" : "Reflect"}
          </button>
        </div>
      </form>

      {running && (
        <section className="r-glass r-in mt-5 p-5 sm:p-6" aria-live="polite" aria-label="Reflection progress">
          <p className="r-eyebrow">Working privately</p>
          <ol className="r-pipe">
            {PIPELINE_STEPS.map((label, index) => (
              <li key={label} className={"r-step" + (index < shown ? " is-done" : index === shown ? " is-active" : "")}>
                <span className="r-node" aria-hidden="true" />
                <span>{label}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {error && !running && (
        <p role="alert" className="r-error mt-4">
          {error}
        </p>
      )}

      {card && !running && (
        <section className="mt-5">
          <ReflectionCard
            key={card.draft.id}
            data={card.draft}
            createdAt={card.saved?.createdAt}
            onDelete={savedId ? () => void remove(savedId) : undefined}
            onRetrySave={card.saved ? undefined : () => void retrySave()}
            onDismiss={card.saved ? undefined : () => setOutcome(null)}
            saving={retrying}
          />
        </section>
      )}

      {historyState === "ready" && pastItems.length > 0 && (
        <section className="mt-10" aria-label="Past reflections">
          <h2 className="r-eyebrow">Past reflections</h2>
          <div className="r-stack mt-3">
            {pastItems.map((item) => (
              <ReflectionCard
                key={item.id}
                data={item}
                createdAt={item.createdAt}
                collapsible
                defaultOpen={false}
                onDelete={() => void remove(item.id)}
              />
            ))}
          </div>
          {showAllLink && (
            <Link to="/reflect/all" className="r-btn mt-4 w-full">
              All reflections ({history.length})
            </Link>
          )}
        </section>
      )}

      {historyState === "ready" && history.length === 0 && !card && !running && (
        <p className="r-line mt-8">Your reflections will gather here, encrypted on your device.</p>
      )}
      {historyState === "error" && <p className="r-line mt-8">Couldn&apos;t load your past reflections.</p>}
    </ReflectShell>
  );
}