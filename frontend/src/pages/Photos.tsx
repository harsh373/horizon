import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import EncryptedImage from "../components/EncryptedImage";
import Lightbox from "../components/Lightbox";
import { decodePhoto } from "../api/journalPhotos.api";
import { fetchPhotoLibraryPage } from "../api/photoLibrary.api";
import type { LibraryPhoto, PhotoSource } from "../api/photoLibrary.api";
import type { DayKey } from "../config/dates";

type LoadState = "idle" | "loading" | "done" | "error";
type FilterValue = "all" | PhotoSource;

const FILTERS: { value: FilterValue; label: string }[] = [
  { value: "all", label: "All" },
  { value: "journal", label: "Journal" },
  { value: "side-quest", label: "Side Quests" },
];

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function monthLabel(date: string): string {
  const [year, month] = date.split("-");
  return `${MONTH_NAMES[Number(month) - 1] ?? ""} ${year}`;
}

function photoKey(photo: LibraryPhoto): string {
  return photo.id + photo.date;
}

// Encrypted journal photos are checked and decoded here, in the browser.
// One that can't be decrypted (or sits on the wrong day) is skipped, never shown broken.
async function readablePhotos(page: LibraryPhoto[]): Promise<LibraryPhoto[]> {
  const checked = await Promise.all(
    page.map(async (photo): Promise<LibraryPhoto | null> => {
      if (!photo.sealed) return photo;
      const decoded = await decodePhoto(photo.date, {
        recordId: photo.sealed.recordId,
        payload: photo.sealed.payload,
        thumbUrl: photo.url,
        fullUrl: photo.url,
      });
      return decoded ? { ...photo, caption: decoded.caption || undefined } : null;
    }),
  );
  return checked.filter((photo): photo is LibraryPhoto => photo !== null);
}

export default function Photos() {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<FilterValue>("all");
  const [photos, setPhotos] = useState<LibraryPhoto[]>([]);
  const [cursor, setCursor] = useState<DayKey | null>(null);
  const [state, setState] = useState<LoadState>("idle");
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  const requestRef = useRef(0);

  const loadMore = useCallback(
    (reset = false) => {
      // A reset (filter change) always goes through and supersedes whatever is in flight.
      if (loadingRef.current && !reset) return;
      if (!reset && state === "done") return;

      const requestId = ++requestRef.current;
      loadingRef.current = true;
      setState("loading");

      fetchPhotoLibraryPage(reset ? null : cursor, filter === "all" ? undefined : filter)
        .then(async ({ photos: page, nextCursor }) => {
          const ready = await readablePhotos(page);
          if (requestId !== requestRef.current) return;
          setPhotos((current) => (reset ? ready : [...current, ...ready]));
          setCursor(nextCursor);
          setState(nextCursor ? "idle" : "done");
        })
        .catch(() => {
          if (requestId === requestRef.current) setState("error");
        })
        .finally(() => {
          if (requestId === requestRef.current) loadingRef.current = false;
        });
    },
    [cursor, state, filter],
  );

  // Reload from scratch whenever the source filter changes.
  useEffect(() => {
    setPhotos([]);
    setCursor(null);
    setState("idle");
    loadMore(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) loadMore();
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore]);

  const months = useMemo(() => {
    const groups: { label: string; items: LibraryPhoto[] }[] = [];
    photos.forEach((photo) => {
      const label = monthLabel(photo.date);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(photo);
      } else {
        groups.push({ label, items: [photo] });
      }
    });
    return groups;
  }, [photos]);

  // The lightbox only shows plain photos (side quests). Journal photos are encrypted,
  // so tapping one opens its journal day instead.
  const viewable = useMemo(() => photos.filter((photo) => !photo.sealed), [photos]);
  const activeIndex = activeKey !== null ? viewable.findIndex((photo) => photoKey(photo) === activeKey) : -1;
  const activePhoto = viewable[activeIndex] ?? null;
  const prevPhoto = activeIndex > 0 ? viewable[activeIndex - 1] : undefined;
  const nextPhoto = activeIndex >= 0 ? viewable[activeIndex + 1] : undefined;

  function open(photo: LibraryPhoto) {
    if (photo.sealed) navigate(photo.sourceHref);
    else setActiveKey(photoKey(photo));
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] px-5 pb-24 pt-6 sm:px-8 lg:px-12 lg:pt-12">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-4">
        <h1 className="type-display">Photos</h1>
        <div className="flex items-center gap-0.5 rounded-control bg-selected p-0.5">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              className={
                "flex h-8 items-center whitespace-nowrap rounded-[7px] px-3 text-[13px] font-medium transition-colors duration-150 " +
                (filter === f.value ? "bg-bg text-text shadow-sm ring-1 ring-border" : "text-secondary hover:text-text")
              }
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {photos.length === 0 && state === "done" && (
        <p className="mt-10 text-[15px] text-secondary">No photos here yet.</p>
      )}

      <div className="mt-8 space-y-12">
        {months.map((group) => (
          <div key={group.label}>
            <h2 className="mb-3 text-[17px] font-semibold tracking-tight">{group.label}</h2>
            <div className="grid grid-cols-3 gap-1 sm:grid-cols-4 lg:grid-cols-5">
              {group.items.map((photo) => (
                <button
                  key={photoKey(photo)}
                  type="button"
                  onClick={() => open(photo)}
                  className="aspect-square overflow-hidden rounded-[8px] bg-surface transition-opacity duration-150 hover:opacity-90"
                >
                  {photo.sealed ? (
                    <EncryptedImage
                      kind="photo-thumb"
                      recordId={photo.sealed.recordId}
                      url={photo.url}
                      alt={photo.caption ?? ""}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <img
                      src={photo.url}
                      alt={photo.caption ?? ""}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  )}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div ref={sentinelRef} className="h-1" />

      {state === "loading" && <p className="py-6 text-center text-[13px] text-tertiary">Loading…</p>}
      {state === "error" && (
        <div className="py-6 text-center">
          <p className="text-[13px] text-alert">Couldn&apos;t load more.</p>
          <button type="button" onClick={() => loadMore()} className="mt-2 text-[13px] underline underline-offset-2">
            Try again
          </button>
        </div>
      )}

      {activePhoto && (
        <Lightbox
          photo={activePhoto}
          onClose={() => setActiveKey(null)}
          onPrev={prevPhoto ? () => setActiveKey(photoKey(prevPhoto)) : undefined}
          onNext={nextPhoto ? () => setActiveKey(photoKey(nextPhoto)) : undefined}
        />
      )}
    </div>
  );
}