import { useState } from "react";
import type { ReactNode } from "react";
import ImmersiveGalaxy from "./ImmersiveGalaxy";
import "../pages/reflect.css";

// The always-dark night sky and scroll area shared by the Reflect pages.
export default function ReflectShell({ children }: { children: ReactNode }) {
  const [reduced] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  return (
    <div className="reflect relative h-full min-h-[calc(100dvh-3.75rem)] overflow-hidden bg-black lg:min-h-0">
      <div className="r-sky" aria-hidden="true">
        <ImmersiveGalaxy reducedMotion={reduced} quiet />
      </div>

      <div className="r-scroll">
        <div className="r-wrap">{children}</div>
      </div>
    </div>
  );
}