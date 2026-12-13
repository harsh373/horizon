import { useUser } from "@clerk/react";
import axios from "axios";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { useState } from "react";
import type { ChangeEvent, FormEvent, KeyboardEvent } from "react";
import { updateVaultRecord } from "../api/vault.api";
import { VaultError } from "../crypto/errors";
import { resetPassphraseWithRecoveryCode, unlockWithPassphrase, unlockWithRecoveryCode } from "../crypto/vaultCrypto";
import type { VaultRecord } from "../crypto/vaultCrypto";
import "../pages/gate.css";
import { useAuth } from "./AuthProvider";
import PasswordFields from "./PasswordFields";

type Mode = "password" | "recovery" | "reset";

interface VaultUnlockProps {
  record: VaultRecord;
  revision: number;
  lockOnClose: boolean;
  onUnlocked: (key: CryptoKey, record: VaultRecord, revision: number, remember: boolean) => Promise<void>;
}

const CAN_MASK_TEXTAREA =
  typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("-webkit-text-security", "disc");

function describe(error: unknown, mode: Mode): string {
  if (error instanceof VaultError) {
    if (error.code === "WRONG_SECRET") {
      return mode === "recovery" ? "That recovery key isn't right." : "That password isn't right.";
    }
    return error.message;
  }
  if (axios.isAxiosError(error) && error.response?.status === 409) {
    return "Your vault changed somewhere else. Reload the page and try again.";
  }
  return "Something went wrong. Check your connection and try again.";
}

export default function VaultUnlock({ record, revision, lockOnClose, onUnlocked }: VaultUnlockProps) {
  const { lock } = useAuth();
  const { user } = useUser();

  const firstName = user?.firstName?.trim() || "";
  const title = firstName ? `${firstName}'s Horizon` : "Horizon";
  const email = user?.primaryEmailAddress?.emailAddress ?? "Horizon";
  const emailName = user?.primaryEmailAddress?.emailAddress?.split("@")[0] ?? "";
  const avoid = [emailName, firstName, user?.lastName ?? ""].filter((token) => token.length >= 4);

  const [mode, setMode] = useState<Mode>("password");
  const [password, setPassword] = useState("");
  const [recoveryInput, setRecoveryInput] = useState("");
  const [verifiedCode, setVerifiedCode] = useState("");
  const [remember, setRemember] = useState(!lockOnClose);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shakeKey, setShakeKey] = useState(0);

  const canSubmitPassword = password.length > 0 && !busy;

  async function submitPassword() {
    if (!canSubmitPassword) return;
    setBusy(true);
    setError("");
    try {
      const key = await unlockWithPassphrase(record, password);
      await onUnlocked(key, record, revision, lockOnClose ? false : remember);
    } catch (err) {
      setError(describe(err, "password"));
      setShakeKey((k) => k + 1);
      setPassword("");
      setBusy(false);
    }
  }

  async function submitRecovery(event: FormEvent) {
    event.preventDefault();
    if (busy || recoveryInput.trim().length === 0) return;
    setBusy(true);
    setError("");
    try {
      await unlockWithRecoveryCode(record, recoveryInput);
      setVerifiedCode(recoveryInput);
      setMode("reset");
    } catch (err) {
      setError(describe(err, "recovery"));
      setShakeKey((k) => k + 1);
    }
    setBusy(false);
  }

  async function submitReset(newPassword: string) {
    setBusy(true);
    setError("");
    try {
      const { record: next, masterKey } = await resetPassphraseWithRecoveryCode(record, verifiedCode, newPassword);
      const newRevision = await updateVaultRecord(next, revision);
      await onUnlocked(masterKey, next, newRevision, lockOnClose ? false : remember);
    } catch (err) {
      setError(describe(err, "reset"));
      setBusy(false);
    }
  }

  function handlePasswordChange(value: string) {
    setPassword(value);
    if (error) setError("");
  }

  const fieldClass =
    "h-14 w-full rounded-card bg-transparent pl-5 pr-14 text-[17px] text-text placeholder:text-tertiary focus:outline-none";

  const glassBoxClass =
    "gate-field relative rounded-card border bg-surface backdrop-blur-[22px] backdrop-saturate-150 shadow-[inset_0_0.5px_0_rgba(255,255,255,0.15),0_24px_60px_rgba(0,0,0,0.7)] transition-colors focus-within:border-secondary " +
    (error ? "shake border-alert/60" : "border-border");

  return (
    <div className="desktop-backdrop h-dvh w-full overflow-hidden lg:p-7 xl:p-9">
      <div className="relative mx-auto flex h-full w-full overflow-hidden bg-bg text-text lg:max-w-[1440px] lg:rounded-[22px] lg:border lg:border-window lg:shadow-window">
        <div className="min-w-0 flex-1 overflow-y-auto">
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

            <div className="fade-up relative z-10 w-full max-w-sm py-10 text-center">
              <img
                src="/logo.png"
                alt=""
                aria-hidden="true"
                draggable={false}
                className="mx-auto h-16 w-16 select-none rounded-[16px] object-contain ring-1 ring-border"
              />

              {firstName && (
                <p className="mt-5 text-[11px] font-medium uppercase tracking-[0.22em] text-tertiary">Horizon</p>
              )}

              <h1
                className={
                  (firstName ? "mt-2" : "mt-6") +
                  " font-serif text-[2.25rem] font-medium leading-tight tracking-tight sm:text-[2.6rem]"
                }
              >
                {mode === "reset" ? "Choose a new password" : title}
              </h1>

              <p className="mt-3 text-[16px] text-secondary">
                {mode === "recovery"
                  ? "Enter your recovery key to unlock."
                  : mode === "reset"
                    ? "Set a new password for your vault."
                    : "A private archive of your life."}
              </p>

              {mode === "password" && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitPassword();
                  }}
                  className="mt-10"
                >
                  <div key={shakeKey} className={glassBoxClass}>
                    <label htmlFor="vault-secret" className="sr-only">
                      Password
                    </label>

                    {CAN_MASK_TEXTAREA ? (
                      <textarea
                        id="vault-secret"
                        rows={1}
                        autoFocus
                        placeholder="Password"
                        value={password}
                        disabled={busy}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="go"
                        onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
                          handlePasswordChange(event.target.value.replace(/[\r\n]+/g, ""))
                        }
                        onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void submitPassword();
                          }
                        }}
                        className={
                          fieldClass + " block resize-none overflow-hidden py-4 leading-6 [-webkit-text-security:disc]"
                        }
                      />
                    ) : (
                      <input
                        id="vault-secret"
                        type="password"
                        autoFocus
                        placeholder="Password"
                        value={password}
                        disabled={busy}
                        autoComplete="off"
                        onChange={(event) => handlePasswordChange(event.target.value)}
                        className={fieldClass}
                      />
                    )}

                    <button
                      type="submit"
                      disabled={!canSubmitPassword}
                      aria-label="Unlock"
                      className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-text text-bg transition-all duration-200 enabled:hover:opacity-85 disabled:bg-selected disabled:text-tertiary"
                    >
                      {busy ? <LoaderCircle size={18} className="animate-spin" /> : <ArrowRight size={18} />}
                    </button>
                  </div>

                  <p role="alert" className="mt-4 min-h-5 text-[14px] text-alert">
                    {error}
                  </p>

                  {!lockOnClose && (
                    <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-[13px] text-secondary">
                      <input
                        type="checkbox"
                        checked={remember}
                        onChange={(event) => setRemember(event.target.checked)}
                        className="h-3.5 w-3.5 accent-white"
                      />
                      <span>Stay unlocked on this device</span>
                    </label>
                  )}

                  <div className="mt-6 flex items-center justify-center gap-4 text-[13px] text-tertiary">
                    <button
                      type="button"
                      onClick={() => {
                        setError("");
                        setMode("recovery");
                      }}
                      className="transition-colors hover:text-secondary"
                    >
                      Use recovery key
                    </button>
                    <span aria-hidden="true">·</span>
                    <button type="button" onClick={() => void lock()} className="transition-colors hover:text-secondary">
                      Sign out
                    </button>
                  </div>
                </form>
              )}

              {mode === "recovery" && (
                <form onSubmit={submitRecovery} className="mt-10 space-y-4 text-left">
                  <div key={shakeKey} className={glassBoxClass}>
                    <label htmlFor="vault-recovery" className="sr-only">
                      Recovery key
                    </label>
                    <input
                      id="vault-recovery"
                      type="text"
                      autoFocus
                      value={recoveryInput}
                      disabled={busy}
                      onChange={(event) => {
                        setRecoveryInput(event.target.value);
                        if (error) setError("");
                      }}
                      placeholder="XXXX-XXXX-XXXX-XXXX-..."
                      className={fieldClass + " font-mono text-[14px] uppercase"}
                    />
                    <button
                      type="submit"
                      disabled={busy || recoveryInput.trim().length === 0}
                      aria-label="Continue"
                      className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-text text-bg transition-all duration-200 enabled:hover:opacity-85 disabled:bg-selected disabled:text-tertiary"
                    >
                      {busy ? <LoaderCircle size={18} className="animate-spin" /> : <ArrowRight size={18} />}
                    </button>
                  </div>

                  <p role="alert" className="min-h-5 text-center text-[14px] text-alert">
                    {error}
                  </p>

                  <div className="text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setError("");
                        setMode("password");
                      }}
                      className="text-[13px] text-tertiary transition-colors hover:text-secondary"
                    >
                      Back to password
                    </button>
                  </div>
                </form>
              )}

              {mode === "reset" && (
                <div className="mt-8 text-left">
                  <PasswordFields
                    username={email}
                    avoid={avoid}
                    busy={busy}
                    error={error}
                    submitLabel="Save new password"
                    onSubmit={submitReset}
                  />
                </div>
              )}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}