import { useState } from "react";
import type { DayKey } from "../config/dates";
import { fetchEntry, saveEntry, type Mood } from "../api/journal.api";
import { uploadJournalPhoto } from "../api/journalPhotos.api";
import { createTrack, createLog, type TrackIconKey, type TrackStatus } from "../api/tracks.api";
import { createThought, saveThought, reorderThoughts } from "../api/thoughts.api";
import { createQuote } from "../api/quotes.api";

interface BackupPhoto {
  url: string;
  publicId?: string;
  caption?: string;
}

interface BackupEntry {
  date: string;
  whatIDidToday?: string;
  whatDrainedMe?: string;
  tomorrowDifferent?: string;
  dailySummary?: string;
  mood?: string;
  location?: string;
  photos?: BackupPhoto[];
}

interface BackupTrack {
  _id: string;
  title: string;
  subtitle?: string;
  icon?: TrackIconKey;
  unit?: string;
  status?: TrackStatus;
}

interface BackupTrackLog {
  trackId: string;
  date: string;
  note?: string;
  amount?: number | null;
}

interface BackupThought {
  title?: string;
  body?: string;
  order?: number;
}

interface BackupQuote {
  clientKey?: string;
  text: string;
  author?: string;
  note?: string;
  x: number;
  y: number;
}

interface HarshBackup {
  entries: BackupEntry[];
  tracks: BackupTrack[];
  trackLogs: BackupTrackLog[];
  thoughts: BackupThought[];
  quotes: BackupQuote[];
}

const VALID_MOODS = new Set<Mood>(["good", "neutral", "tough", "special"]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function toMood(val?: string): Mood {
  return val && VALID_MOODS.has(val as Mood) ? (val as Mood) : "neutral";
}

export default function Migrate() {
  const [backup, setBackup] = useState<HarshBackup | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("Load harsh-backup.json to begin.");
  const [logs, setLogs] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);

  const [runEntries, setRunEntries] = useState(true);
  const [runPhotos, setRunPhotos] = useState(true);
  const [runTracks, setRunTracks] = useState(true);
  const [runThoughts, setRunThoughts] = useState(true);
  const [runQuotes, setRunQuotes] = useState(true);

  const pushLog = (msg: string) => setLogs((prev) => [msg, ...prev].slice(0, 200));
  const pushErr = (msg: string) => setErrors((prev) => [...prev, msg]);

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as HarshBackup;
      setBackup(parsed);
      setErrors([]);
      setLogs([]);
      const photoCount = parsed.entries.reduce((s, x) => s + (x.photos?.length ?? 0), 0);
      setStatus(
        `Loaded: ${parsed.entries.length} entries, ${photoCount} photos, ${parsed.tracks.length} tracks, ${parsed.trackLogs.length} logs, ${parsed.thoughts.length} thoughts, ${parsed.quotes.length} quotes.`,
      );
    } catch (err) {
      setStatus(`Failed to parse JSON: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  async function startMigration() {
    if (!backup || running) return;
    setRunning(true);
    setErrors([]);
    setLogs([]);

    try {
      // 1. Journal Entries (idempotent PUT by date)
      if (runEntries) {
        for (const [i, e] of backup.entries.entries()) {
          setStatus(`Entries: ${i + 1} / ${backup.entries.length} (${e.date})`);
          try {
            await saveEntry(e.date as DayKey, {
              whatIDidToday: e.whatIDidToday ?? "",
              whatDrainedMe: e.whatDrainedMe ?? "",
              tomorrowDifferent: e.tomorrowDifferent ?? "",
              dailySummary: e.dailySummary ?? "",
              mood: toMood(e.mood),
              location: e.location ?? "",
            });
            pushLog(`Entry saved: ${e.date}`);
          } catch (err) {
            pushErr(`Entry ${e.date}: ${err instanceof Error ? err.message : "failed"}`);
          }
          await sleep(120);
        }
      }

      // 2. Journal Photos (skips days that already have the same photo count)
      if (runPhotos) {
        const totalPhotos = backup.entries.reduce((s, x) => s + (x.photos?.length ?? 0), 0);
        let done = 0;

        for (const e of backup.entries) {
          const photos = e.photos ?? [];
          if (photos.length === 0) continue;

          const existing = await fetchEntry(e.date as DayKey).catch(() => null);
          if (existing && existing.photos.length >= photos.length) {
            done += photos.length;
            pushLog(`Skipped ${e.date} photos (already has ${existing.photos.length})`);
            continue;
          }

          for (const [pIdx, photo] of photos.entries()) {
            done += 1;
            setStatus(`Photos: ${done} / ${totalPhotos} (${e.date} #${pIdx + 1})`);
            try {
              const res = await fetch(photo.url);
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const blob = await res.blob();
              const file = new File([blob], `${e.date}-${pIdx + 1}.jpg`, {
                type: blob.type || "image/jpeg",
              });
              await uploadJournalPhoto(e.date as DayKey, file);
              pushLog(`Photo uploaded: ${e.date} #${pIdx + 1}`);
            } catch (err) {
              pushErr(`Photo ${e.date} #${pIdx + 1} (${photo.url}): ${err instanceof Error ? err.message : "failed"}`);
            }
            await sleep(200);
          }
        }
      }

      // 3. Tracks + TrackLogs (maps old Mongo _id -> new Horizon UUID)
      if (runTracks) {
        const trackIdMap = new Map<string, string>();
        for (const [i, t] of backup.tracks.entries()) {
          setStatus(`Tracks: ${i + 1} / ${backup.tracks.length} (${t.title})`);
          try {
            const created = await createTrack({
              title: t.title || "Untitled track",
              subtitle: t.subtitle ?? "",
              icon: t.icon ?? "target",
              unit: t.unit ?? "",
              status: t.status ?? "active",
            });
            trackIdMap.set(String(t._id), created.id);
            pushLog(`Track created: ${t.title}`);
          } catch (err) {
            pushErr(`Track "${t.title}": ${err instanceof Error ? err.message : "failed"}`);
          }
          await sleep(120);
        }

        for (const [i, l] of backup.trackLogs.entries()) {
          const newTrackId = trackIdMap.get(String(l.trackId));
          setStatus(`Track logs: ${i + 1} / ${backup.trackLogs.length} (${l.date})`);
          if (!newTrackId) {
            pushErr(`TrackLog ${l.date}: missing mapped trackId ${l.trackId}`);
            continue;
          }
          try {
            await createLog(newTrackId, {
              date: l.date as DayKey,
              note: l.note ?? "",
              amount: l.amount ?? null,
            });
          } catch (err) {
            pushErr(`TrackLog ${l.date}: ${err instanceof Error ? err.message : "failed"}`);
          }
          await sleep(100);
        }
        pushLog(`Track logs finished (${backup.trackLogs.length})`);
      }

      // 4. Thoughts (preserves exact order)
      if (runThoughts) {
        const orderedIds: string[] = [];
        for (const [i, th] of backup.thoughts.entries()) {
          const title = (th.title ?? "").trim();
          const body = th.body ?? "";
          if (!title && !body) continue;

          setStatus(`Thoughts: ${i + 1} / ${backup.thoughts.length}`);
          try {
            const created = await createThought();
            await saveThought(created.id, { title, body });
            orderedIds.push(created.id);
            pushLog(`Thought saved: ${title || "(untitled)"}`);
          } catch (err) {
            pushErr(`Thought #${i + 1}: ${err instanceof Error ? err.message : "failed"}`);
          }
          await sleep(120);
        }
        if (orderedIds.length > 1) {
          await reorderThoughts(orderedIds).catch((err) =>
            pushErr(`Reorder thoughts: ${err instanceof Error ? err.message : "failed"}`),
          );
        }
      }

      // 5. Quotes (preserves x, y map coordinates)
      if (runQuotes) {
        for (const [i, q] of backup.quotes.entries()) {
          if (!q.text?.trim()) continue;
          setStatus(`Quotes: ${i + 1} / ${backup.quotes.length}`);
          try {
            await createQuote({
              text: q.text,
              author: q.author ?? "",
              note: q.note ?? "",
              x: q.x,
              y: q.y,
              clientKey: q.clientKey || crypto.randomUUID(),
            });
            pushLog(`Quote saved #${i + 1}`);
          } catch (err) {
            pushErr(`Quote #${i + 1}: ${err instanceof Error ? err.message : "failed"}`);
          }
          await sleep(120);
        }
      }

      setStatus("Migration complete. Check errors below (if any).");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6 text-sm">
      <h1 className="text-xl font-semibold">Horizon Local Migration</h1>
      <p className="opacity-75">
        Encrypts everything locally with your unlocked Vault Master Key and uploads via Horizon APIs. Keep this tab open until finished.
      </p>

      <input type="file" accept="application/json" onChange={onFileChange} disabled={running} />

      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={runEntries} onChange={(e) => setRunEntries(e.target.checked)} disabled={running} />
          Entries ({backup?.entries.length ?? 0})
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={runPhotos} onChange={(e) => setRunPhotos(e.target.checked)} disabled={running} />
          Photos ({backup?.entries.reduce((s, x) => s + (x.photos?.length ?? 0), 0) ?? 0})
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={runTracks} onChange={(e) => setRunTracks(e.target.checked)} disabled={running} />
          Tracks & Logs ({backup?.tracks.length ?? 0} / {backup?.trackLogs.length ?? 0})
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={runThoughts} onChange={(e) => setRunThoughts(e.target.checked)} disabled={running} />
          Thoughts ({backup?.thoughts.length ?? 0})
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={runQuotes} onChange={(e) => setRunQuotes(e.target.checked)} disabled={running} />
          Quotes ({backup?.quotes.length ?? 0})
        </label>
      </div>

      <button
        onClick={startMigration}
        disabled={!backup || running}
        className="rounded-lg border border-current px-4 py-2 font-medium disabled:opacity-40"
      >
        {running ? "Migrating..." : "Start Encrypted Migration"}
      </button>

      <div className="rounded-lg border border-white/15 p-3 font-mono text-xs">{status}</div>

      {errors.length > 0 && (
        <div className="space-y-1 rounded-lg border border-red-500/40 bg-red-500/10 p-3 font-mono text-xs text-red-300">
          <div className="font-semibold">Errors ({errors.length}):</div>
          {errors.map((err, i) => (
            <div key={i}>{err}</div>
          ))}
        </div>
      )}

      {logs.length > 0 && (
        <div className="max-h-64 overflow-y-auto rounded-lg border border-white/10 p-3 font-mono text-xs opacity-75">
          {logs.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}