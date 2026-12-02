import { SignInButton } from "@clerk/react";
import { ArrowRight, Lock, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import "./gate.css";
import "./gate-hero.css";

// ---- Observatory preview (pure SVG + CSS, no media files) ----

const SKY_W = 600;
const SKY_H = 150;
// Seconds between one star appearing and the next.
const BIRTH_STEP = 0.6;

// One gentle path across the sky: each point is a "day" that becomes a star.
const CONSTELLATION: ReadonlyArray<readonly [number, number]> = [
  [60, 112],
  [135, 84],
  [205, 104],
  [275, 58],
  [345, 82],
  [415, 40],
  [480, 76],
  [540, 52],
];

function ObservatoryPreview() {
  const lastIndex = CONSTELLATION.length - 1;

  return (
    <div className="gh-preview mt-6 h-[120px] w-full sm:h-[140px]" aria-hidden="true">
      <svg className="gh-svg" viewBox={`0 0 ${SKY_W} ${SKY_H}`} preserveAspectRatio="xMidYMid meet">
        {CONSTELLATION.slice(0, lastIndex).map(([x1, y1], i) => {
          const next = CONSTELLATION[i + 1];
          if (!next) return null;
          const [x2, y2] = next;
          return (
            <line
              key={`line-${i}`}
              className="gh-line"
              pathLength={1}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              style={{ animationDelay: `${i * BIRTH_STEP + 0.3}s` }}
            />
          );
        })}

        {CONSTELLATION.map(([x, y], i) => (
          <g key={`star-${i}`} className="gh-twinkle" style={{ animationDelay: `-${i * 0.9}s` }}>
            <circle
              className="gh-star"
              cx={x}
              cy={y}
              r={i === lastIndex ? 3.4 : 2.4}
              style={{ animationDelay: `${i * BIRTH_STEP}s` }}
            />
          </g>
        ))}
      </svg>
    </div>
  );
}

// ---- "How encryption works" dialog ----

// VERIFY these four lines against crypto/vaultWrap.ts and serverKey.ts before launch.
const HOW_IT_WORKS = [
  "Clerk handles sign-in only. It never sees your entries or your keys.",
  "Your browser generates a random AES-256-GCM master key. That key encrypts everything you write.",
  "Your vault password wraps the master key using PBKDF2, locally. The password never leaves your device.",
  "The database stores only ciphertext and IVs. Without your vault password, it's unreadable.",
];

function HowItWorksDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-5"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="gh-how-title"
        className="relative w-full max-w-md rounded-[18px] border border-border bg-bg p-6 text-left text-text shadow-window"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-control text-secondary transition-colors duration-150 hover:bg-hover hover:text-text"
        >
          <X size={16} aria-hidden="true" />
        </button>
        <h2 id="gh-how-title" className="font-serif text-[1.35rem] font-medium tracking-tight">
          How encryption works
        </h2>
        <ol className="mt-4 list-decimal space-y-3 pl-5 text-[14px] leading-relaxed text-secondary marker:text-tertiary">
          {HOW_IT_WORKS.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}

// ---- The page ----

export default function Gate() {
  const [showHow, setShowHow] = useState(false);
  const closeHow = useCallback(() => setShowHow(false), []);

  return (
    <main className="gate relative flex min-h-full items-center justify-center overflow-hidden bg-bg px-6 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <div className="gate-sky" aria-hidden="true">
        <span className="gate-haze" />
        <span className="gate-band" />
        <span className="gate-neb gate-neb-a" />
        <span className="gate-neb gate-neb-b" />
        <span className="gate-neb gate-neb-c" />
        <span className="gate-dust" />
        <span className="gate-near" />
        <span className="gate-nova" />
        <span className="gate-shoot" />
      </div>

      <div className="fade-up relative z-10 flex w-full max-w-xl flex-col items-center py-8 text-center">
        <img
          src="/logo.png"
          alt=""
          aria-hidden="true"
          draggable={false}
          className="mx-auto h-11 w-11 select-none rounded-[12px] object-contain ring-1 ring-border"
        />
        <p className="mt-3 text-[11px] font-medium uppercase tracking-[0.22em] text-tertiary">Horizon</p>
        <h1 className="mt-3 max-w-[30ch] font-serif text-[1.75rem] font-medium leading-[1.2] tracking-tight sm:text-[2.1rem]">
          A zero-knowledge journal where every day becomes a star.
        </h1>
        <p className="mt-3 max-w-[46ch] text-[14px] leading-relaxed text-secondary">
          Write freely in a quiet daily space. Explore your year as a constellation—encrypted locally in your
          browser so even the server can&apos;t read a word.
        </p>

        <ObservatoryPreview />

        {/* One small button. Clerk's sign-in opens as a popup only when it's clicked. */}
        <SignInButton mode="modal">
          <button
            type="button"
            className="mt-6 inline-flex h-11 items-center gap-2 rounded-full bg-text px-6 text-[15px] font-semibold text-bg transition-opacity duration-200 hover:opacity-85 active:scale-[0.98]"
          >
            Log in
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </SignInButton>

        <p className="mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[12px] text-tertiary">
          <Lock size={12} aria-hidden="true" />
          <span>Client-side AES-256-GCM</span>
          <span aria-hidden="true">·</span>
          <span>Local vault password</span>
          <span aria-hidden="true">·</span>
          <span>Zero server-side plaintext</span>
        </p>

        <div className="mt-3 flex items-center gap-4 text-[13px] text-secondary">
          <button
            type="button"
            onClick={() => setShowHow(true)}
            className="underline decoration-border underline-offset-4 transition-colors duration-150 hover:text-text"
          >
            How encryption works
          </button>
          <Link to="/privacy" className="transition-colors duration-150 hover:text-text">
            Privacy
          </Link>
        </div>
      </div>

      {showHow && <HowItWorksDialog onClose={closeHow} />}
    </main>
  );
}