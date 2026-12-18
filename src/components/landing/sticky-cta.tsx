"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";

/** Mobile-only bar that appears once the hero CTAs scroll away. */
export function StickyCta() {
  const [shown, setShown] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const onScroll = () => setShown(window.scrollY > 640);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (dismissed) return null;

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:hidden"
      style={{
        transform: shown ? "none" : "translateY(120%)",
        transition: "transform 350ms cubic-bezier(0.22,1,0.36,1)",
        pointerEvents: shown ? "auto" : "none",
      }}
      aria-hidden={!shown}
    >
      <div className="flex items-center gap-2 rounded-[20px] bg-navy p-2 pl-4 shadow-[0_16px_40px_-12px_rgba(20,33,61,0.5)]">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-white">
          Split the spend. Keep the friendship.
        </p>
        <Link
          href="/login?mode=signup&next=/app%3Fnew%3D1"
          tabIndex={shown ? 0 : -1}
          className="inline-flex h-11 shrink-0 items-center rounded-[14px] bg-mango px-4 font-semibold text-navy transition active:translate-y-px"
        >
          Start a group
        </Link>
        <button
          onClick={() => setDismissed(true)}
          tabIndex={shown ? 0 : -1}
          aria-label="Dismiss"
          className="flex h-11 w-9 shrink-0 items-center justify-center rounded-full text-white/70"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
