import Link from "next/link";
import { Logo } from "@/components/primitives";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[520px] flex-col px-5 py-8">
      <Link href="/" aria-label="Tabsy home">
        <Logo size={28} />
      </Link>
      <div className="my-auto">
        <h1 className="font-display text-[40px] font-extrabold leading-tight tracking-tight">
          This page split without paying.
        </h1>
        <p className="mt-3 leading-relaxed text-muted">
          The link may be old, or the group may have moved. Your groups are
          still where you left them.
        </p>
        <Link
          href="/app"
          className="mt-6 inline-flex h-[52px] items-center rounded-[14px] bg-mango px-7 font-semibold text-navy"
        >
          Go to your groups
        </Link>
      </div>
    </main>
  );
}
