import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/primitives";

export const metadata: Metadata = { title: "Terms of use" };

export default function TermsPage() {
  return (
    <main className="mx-auto w-full max-w-[720px] px-5 py-8">
      <Link href="/" aria-label="Tabsy home"><Logo size={26} /></Link>
      <h1 className="mt-10 font-display text-[36px] font-extrabold tracking-tight">Terms of use</h1>
      <p className="mt-3 rounded-[14px] bg-surface2 px-4 py-3 text-sm text-muted">
        Draft, pending legal review. By continuing to use Tabsy you agree to
        these terms and the privacy policy.
      </p>
      <div className="mt-8 space-y-6 leading-relaxed text-ink/90">
        <section>
          <h2 className="font-display text-xl font-bold">What Tabsy is</h2>
          <p className="mt-2">Tabsy is a record-keeping tool for shared expenses. It does not hold, move, or process money, and it does not verify that any payment actually happened. A settlement marked in Tabsy is a record made by a group member, nothing more.</p>
        </section>
        <section>
          <h2 className="font-display text-xl font-bold">Your responsibilities</h2>
          <p className="mt-2">Keep your account secure, record expenses honestly, and only invite people you know. Exchange rates shown in Tabsy are indicative; the rate you agree with your group is what counts.</p>
        </section>
        <section>
          <h2 className="font-display text-xl font-bold">Availability</h2>
          <p className="mt-2">Tabsy is provided as-is while it grows. We may change or discontinue features, and we will give reasonable notice before anything that affects your records. Export your data any time from your profile.</p>
        </section>
        <section>
          <h2 className="font-display text-xl font-bold">Contact</h2>
          <p className="mt-2">Questions about these terms: <a className="underline" href="mailto:aatifahmedsheikh@gmail.com">aatifahmedsheikh@gmail.com</a>.</p>
        </section>
      </div>
    </main>
  );
}
