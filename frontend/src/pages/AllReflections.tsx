import { ChevronLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { deleteReflection, fetchReflections } from "../api/reflect.api";
import type { SavedReflection } from "../api/reflect.api";
import ReflectShell from "../components/ReflectShell";
import ReflectionCard from "../components/ReflectionCard";

type LoadState = "loading" | "ready" | "error";

export default function AllReflections() {
  const [items, setItems] = useState<SavedReflection[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const [failedId, setFailedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    fetchReflections()
      .then((list) => {
        if (cancelled) return;
        setItems(list);
        setState("ready");
      })
      .catch(() => {
        if (!cancelled) setState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  async function remove(id: string) {
    setFailedId(null);
    try {
      await deleteReflection(id);
      setItems((current) => current.filter((item) => item.id !== id));
    } catch {
      setFailedId(id);
    }
  }

  return (
    <ReflectShell>
      <header className="r-in">
        <Link to="/reflect" className="r-btn mb-5">
          <ChevronLeft size={15} strokeWidth={1.9} aria-hidden="true" />
          Reflect
        </Link>
        <p className="r-eyebrow">Horizon</p>
        <h1 className="r-title">All reflections</h1>
      </header>

      {state === "loading" && <p className="r-line mt-8">Opening your reflections…</p>}

      {state === "error" && (
        <p className="r-line mt-8">
          Couldn&apos;t load your reflections.{" "}
          <button type="button" className="r-link" onClick={() => setReloadKey((key) => key + 1)}>
            Try again
          </button>
        </p>
      )}

      {state === "ready" && items.length === 0 && (
        <p className="r-line mt-8">No saved reflections yet.</p>
      )}

      {state === "ready" && items.length > 0 && (
        <div className="r-stack mt-6">
          {items.map((item) => (
            <div key={item.id}>
              <ReflectionCard
                data={item}
                createdAt={item.createdAt}
                collapsible
                defaultOpen={false}
                onDelete={() => void remove(item.id)}
              />
              {failedId === item.id && (
                <p role="alert" className="r-error mt-2">
                  Couldn&apos;t delete that reflection. Try again.
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </ReflectShell>
  );
}