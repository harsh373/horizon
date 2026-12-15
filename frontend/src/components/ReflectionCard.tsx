import { Trash2 } from "lucide-react";
import { useState } from "react";
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import type { ReflectionDraft } from "../api/reflect.api";
import { parseDayKey } from "../config/dates";
import "./reflectionCard.css";

const monthDayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const stampFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// "2026-12-08" -> "Dec 8"
export function shortDay(day: string): string {
  const parts = parseDayKey(day);
  return parts ? monthDayFormat.format(new Date(Date.UTC(parts.year, parts.month - 1, parts.day))) : day;
}

function formatStamp(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : stampFormat.format(date);
}

function rangeLabel(data: ReflectionDraft): string {
  if (data.mode === "single") return `${shortDay(data.rangeStart)} · Single day`;
  const count = data.dayCount === 1 ? "1 day" : `${data.dayCount} days`;
  if (data.rangeStart === data.rangeEnd) return `${shortDay(data.rangeStart)} · ${count}`;
  return `${shortDay(data.rangeStart)} – ${shortDay(data.rangeEnd)} · ${count}`;
}

function delay(ms: number): CSSProperties {
  return { "--d": `${ms}ms` } as CSSProperties;
}

interface ReflectionCardProps {
  // A saved reflection also fits: it is a draft plus a timestamp.
  data: ReflectionDraft;
  createdAt?: string;
  // History items start closed and open on tap.
  collapsible?: boolean;
  defaultOpen?: boolean;
  onDelete?: () => void;
  // Given only while the reflection has not been saved yet.
  onRetrySave?: () => void;
  onDismiss?: () => void;
  saving?: boolean;
}

export default function ReflectionCard({
  data,
  createdAt,
  collapsible = false,
  defaultOpen = true,
  onDelete,
  onRetrySave,
  onDismiss,
  saving = false,
}: ReflectionCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [confirming, setConfirming] = useState(false);
  const { reflection, question } = data;
  const expanded = !collapsible || open;
  const stamp = createdAt ? formatStamp(createdAt) : "";

  return (
    <article className={"rc" + (expanded ? "" : " is-collapsed")} aria-label="Reflection">
      <header className="rc-head">
        <div>
          <p className="rc-eyebrow">Horizon</p>
          <p className="rc-badge">{rangeLabel(data)}</p>
        </div>
        <div className="rc-side">
          {stamp && (
            <time className="rc-time" dateTime={createdAt}>
              {stamp}
            </time>
          )}
          {onDelete &&
            (confirming ? (
              <span className="rc-confirm">
                <span>Delete?</span>
                <button
                  type="button"
                  className="rc-danger"
                  onClick={() => {
                    setConfirming(false);
                    onDelete();
                  }}
                >
                  Yes
                </button>
                <button type="button" onClick={() => setConfirming(false)}>
                  No
                </button>
              </span>
            ) : (
              <button type="button" className="rc-icon" aria-label="Delete reflection" onClick={() => setConfirming(true)}>
                <Trash2 size={14} strokeWidth={1.75} />
              </button>
            ))}
        </div>
      </header>

      {onRetrySave && (
        <div className="rc-unsaved" role="status">
          <span>Not saved yet. This only lives on screen.</span>
          <button type="button" onClick={onRetrySave} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
          {onDismiss && (
            <button type="button" onClick={onDismiss}>
              Dismiss
            </button>
          )}
        </div>
      )}

      {!expanded ? (
        <button type="button" className="rc-peek" aria-expanded={false} onClick={() => setOpen(true)}>
          {reflection.pattern}
        </button>
      ) : (
        <>
          {question && (
            <section className="rc-sec" style={delay(0)} aria-label="Your question">
              <p className="rc-asked">{question}</p>
              {reflection.answer && <p className="rc-answer">{reflection.answer}</p>}
            </section>
          )}

          <section className="rc-sec" style={delay(60)} aria-label="The pattern">
            <h3 className="rc-label">The Pattern</h3>
            <p className="rc-pattern">{reflection.pattern}</p>
          </section>

          {reflection.evidence.length > 0 && (
            <section className="rc-sec" style={delay(120)} aria-label="Evidence">
              <h3 className="rc-label">Evidence</h3>
              <ul className="rc-evidence">
                {reflection.evidence.map((item) => (
                  <li key={item.date}>
                    <Link to={`/day/${item.date}`} className="rc-pill">
                      {shortDay(item.date)}
                    </Link>
                    <p className="rc-excerpt">{item.excerpt}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="rc-sec" style={delay(180)} aria-label="The blind spot">
            <h3 className="rc-label">The Blind Spot</h3>
            <div className="rc-blind">
              <p>{reflection.blind_spot}</p>
            </div>
          </section>

          {reflection.questions.length > 0 && (
            <section className="rc-sec" style={delay(240)} aria-label="Sharp questions">
              <h3 className="rc-label">Sharp Questions</h3>
              <ol className="rc-questions">
                {reflection.questions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ol>
            </section>
          )}

          <footer className="rc-foot">
            <span>via {data.engine}</span>
            {collapsible && (
              <button type="button" onClick={() => setOpen(false)}>
                Show less
              </button>
            )}
          </footer>
        </>
      )}
    </article>
  );
}