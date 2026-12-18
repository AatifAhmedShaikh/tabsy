import { Logo, PrimaryButton } from "@/components/primitives";

/** First-paint skeleton for /app: same silhouette as the home screen. */
export function AppSkeleton({ label = "Opening your groups…" }: { label?: string }) {
  return (
    <main className="min-h-dvh" aria-busy="true" aria-label={label}>
      <div className="mx-auto w-full max-w-[760px] px-5 pb-28 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7 lg:pt-10">
        <div className="flex items-center justify-between lg:hidden">
          <Logo size={28} />
          <div className="h-11 w-[118px] rounded-full bg-surface2 motion-safe:animate-pulse" />
        </div>
        <div className="mt-8 h-9 w-52 rounded-[10px] bg-surface2 motion-safe:animate-pulse lg:mt-0" />
        <div className="mt-7 grid grid-cols-2 gap-6">
          <div>
            <div className="h-4 w-24 rounded bg-surface2 motion-safe:animate-pulse" />
            <div className="mt-2 h-9 w-32 rounded-[10px] bg-surface2 motion-safe:animate-pulse" />
          </div>
          <div>
            <div className="h-4 w-20 rounded bg-surface2 motion-safe:animate-pulse" />
            <div className="mt-2 h-9 w-32 rounded-[10px] bg-surface2 motion-safe:animate-pulse" />
          </div>
        </div>
        <div className="mt-10 space-y-3">
          {["#5FD3B0", "#FFB400", "#B79CFF"].map((color) => (
            <div key={color} className="flex items-center gap-3.5 py-2">
              <div
                className="h-12 w-12 shrink-0 rounded-[14px] motion-safe:animate-pulse"
                style={{ background: color }}
              />
              <div className="min-w-0 flex-1">
                <div className="h-5 w-40 max-w-full rounded bg-surface2 motion-safe:animate-pulse" />
                <div className="mt-2 h-4 w-28 rounded bg-surface2 motion-safe:animate-pulse" />
              </div>
            </div>
          ))}
        </div>
        <p className="mt-8 text-sm text-muted">{label}</p>
      </div>
      <div
        aria-hidden="true"
        className="fixed inset-x-0 bottom-0 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <div className="mx-auto grid h-16 max-w-[520px] grid-cols-[1fr_1fr_72px_1fr_1fr] items-center justify-items-center">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-6 w-6 rounded-full bg-surface2 motion-safe:animate-pulse" />
          ))}
        </div>
      </div>
    </main>
  );
}

/**
 * Full-screen load failure (session check or first cloud load). Distinct
 * from both the skeleton and the first-run empty state: nothing loaded,
 * here is why in plain words, and a retry that actually re-runs the load.
 */
export function AppLoadError({
  title,
  message,
  onRetry,
  retrying = false,
}: {
  title: string;
  message: string;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <main className="min-h-dvh">
      <div className="mx-auto w-full max-w-[760px] px-5 pb-28 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7 lg:pt-10">
        <div className="lg:hidden">
          <Logo size={28} />
        </div>
        <div className="mt-10 card rounded-[20px] px-5 py-6" role="alert">
          <p className="font-display text-[22px] font-bold">{title}</p>
          <p className="mt-1.5 max-w-[52ch] leading-relaxed text-muted">{message}</p>
          <p className="mt-1.5 max-w-[52ch] leading-relaxed text-muted">
            Your groups are safe in your account — this is only about
            loading them on this device.
          </p>
          <div className="mt-5">
            <PrimaryButton onClick={onRetry} disabled={retrying}>
              {retrying ? "Trying again…" : "Try again"}
            </PrimaryButton>
          </div>
        </div>
      </div>
    </main>
  );
}
