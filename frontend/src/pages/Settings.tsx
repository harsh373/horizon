import { Lock } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import AiSettingsSection from "../components/AiSettingsSection";
import PrivateVaultActions from "../components/PrivateVaultActions";
import { useVault } from "../components/VaultProvider";
import { VaultError } from "../crypto/errors";

export default function Settings() {
  const { lockOnClose, enableLockOnClose, disableLockOnClose, forgetDevice } = useVault();
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [forgotten, setForgotten] = useState(false);

  async function handleToggle() {
    setError("");
    if (lockOnClose) {
      setBusy(true);
      try {
        await disableLockOnClose();
      } finally {
        setBusy(false);
      }
      return;
    }
    setPassword("");
    setConfirming((open) => !open);
  }

  async function handleConfirmEnable(event: FormEvent) {
    event.preventDefault();
    if (busy || password.length === 0) return;
    setBusy(true);
    setError("");
    try {
      await enableLockOnClose(password);
      setConfirming(false);
      setPassword("");
    } catch (err) {
      if (err instanceof VaultError && err.code === "WRONG_SECRET") {
        setError("That password isn't right.");
      } else {
        setError("Couldn't verify your password. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleForget() {
    await forgetDevice();
    setForgotten(true);
  }

  return (
    <div className="mx-auto w-full max-w-[640px] px-5 py-10 sm:px-8 lg:py-16">
      <h1 className="type-display">Settings</h1>

      <section className="mt-10 rounded-card border border-border bg-surface p-6">
        <div className="flex items-center gap-2">
          <Lock size={16} strokeWidth={1.75} className="text-secondary" />
          <h2 className="font-serif text-[1.35rem] leading-snug tracking-tight">Your journal is private</h2>
        </div>

        <div className="mt-4 space-y-4 text-[14px] leading-relaxed text-secondary">
          <p>
            Your journal is locked with your password and recovery key. We don&apos;t keep a copy of your key, so we can&apos;t open your
            journal and we can&apos;t recover it for you.
          </p>
          <p className="font-medium text-text">
            If you lose both your password and your recovery key, your journal is gone for good.
          </p>

          {/* Lock on close toggle */}
          <div className="rounded-control border border-border p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-text">Lock when closed</p>
                <p className="mt-0.5 text-[13px] text-secondary">
                  Ask for your vault password each time you close and reopen Horizon on this device. Minimizing the app stays unlocked.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={lockOnClose}
                disabled={busy}
                onClick={() => void handleToggle()}
                className={
                  "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-border transition-colors duration-200 disabled:opacity-50 " +
                  (lockOnClose ? "bg-text" : "bg-selected")
                }
              >
                <span
                  className={
                    "inline-block h-4 w-4 rounded-full transition-transform duration-200 " +
                    (lockOnClose ? "translate-x-5 bg-bg" : "translate-x-1 bg-secondary")
                  }
                />
              </button>
            </div>

            {confirming && !lockOnClose && (
              <form onSubmit={handleConfirmEnable} className="mt-4 space-y-3 border-t border-border pt-4">
                <p className="text-[13px] text-secondary">
                  Confirm your vault password once to turn this on.
                </p>
                <div className="flex gap-2">
                  <input
                    type="password"
                    autoFocus
                    placeholder="Vault password"
                    value={password}
                    disabled={busy}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (error) setError("");
                    }}
                    className="h-9 flex-1 rounded-control border border-border bg-bg px-3 text-[14px] text-text placeholder:text-tertiary focus:border-secondary focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy || password.length === 0}
                    className="h-9 rounded-control bg-text px-3.5 text-[13px] font-medium text-bg transition-opacity hover:opacity-85 disabled:opacity-40"
                  >
                    {busy ? "Checking…" : "Enable"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setConfirming(false);
                      setPassword("");
                      setError("");
                    }}
                    className="h-9 rounded-control border border-border px-3 text-[13px] text-secondary hover:text-text"
                  >
                    Cancel
                  </button>
                </div>
                {error && (
                  <p role="alert" className="text-[13px] text-alert">
                    {error}
                  </p>
                )}
              </form>
            )}
          </div>

          {!lockOnClose && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => void handleForget()}
                className="h-9 rounded-control border border-border px-3 text-[13px] font-medium text-text transition-colors duration-150 hover:bg-hover"
              >
                Forget this device
              </button>
              {forgotten && (
                <p className="mt-2 text-[13px] text-secondary">
                  Done. This device will ask for your password the next time you open Horizon.
                </p>
              )}
            </div>
          )}

          <PrivateVaultActions />
        </div>
      </section>

      <AiSettingsSection />

      <p className="mt-6 text-[13px] text-tertiary">
        <Link to="/privacy" className="underline underline-offset-2 hover:text-secondary">
          How Horizon handles your data
        </Link>
      </p>
    </div>
  );
}