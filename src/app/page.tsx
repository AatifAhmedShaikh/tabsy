import Link from "next/link";
import { Logo } from "@/components/primitives";
import { LandingDemo } from "@/components/landing-demo";
import { TAGLINE } from "@/lib/types";

const FACTS = [
  {
    title: "Friends can be added by name, before they join",
    body: "Add Sana to the Goa group today and record what she owes. When she opens the invite link, her history is already there waiting for her.",
  },
  {
    title: "Spent abroad? Add it in that currency",
    body: "Type AED 200 in Dubai and Tabsy converts it at today's rate, or at the rate your card actually charged. Everyone still settles in one currency.",
  },
  {
    title: "Settle with the UPI app you already use",
    body: "One tap opens GPay, PhonePe or Paytm with the amount and person filled in. Then you mark it paid, and the balance clears.",
  },
  {
    title: "Tabsy records payments. It never holds money",
    body: "No wallet, no balance to withdraw, nothing to trust us with. Tabsy keeps the record straight; the money moves between you and your friends.",
  },
];

export default function LandingPage() {
  return (
    <div className="mx-auto w-full max-w-[1120px] px-5 sm:px-8">
      <header className="flex items-center justify-between py-5">
        <Logo size={30} />
        <nav className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/app"
            className="hidden h-11 items-center rounded-full px-4 font-medium text-ink sm:inline-flex"
          >
            Open the app
          </Link>
          <Link
            href="/app?new=1"
            className="inline-flex h-11 items-center rounded-full bg-mango px-5 font-semibold text-navy transition active:translate-y-px"
          >
            Start a group
          </Link>
        </nav>
      </header>

      <main>
        <section className="grid items-start gap-10 pb-16 pt-6 sm:pt-12 lg:grid-cols-[1fr_460px] lg:gap-16">
          <div className="pt-2 lg:pt-14">
            <h1 className="font-display text-[44px] font-extrabold leading-[1.04] tracking-tight sm:text-[64px]">
              {TAGLINE}
            </h1>
            <p className="mt-5 max-w-[46ch] text-[19px] leading-relaxed text-muted">
              Tabsy keeps shared expenses straight for flatmates, trips and
              dinners. Add an expense in seconds, see exactly who owes whom,
              and settle over UPI without the awkward follow-up message.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/app?new=1"
                className="inline-flex h-[52px] items-center rounded-[14px] bg-mango px-7 text-base font-semibold text-navy transition active:translate-y-px"
              >
                Start a group
              </Link>
              <Link
                href="/app"
                className="inline-flex h-[52px] items-center rounded-[14px] border-[1.5px] border-ink px-7 text-base font-semibold text-ink transition active:translate-y-px"
              >
                See how it feels
              </Link>
            </div>
            <p className="mt-4 text-sm text-muted">
              Free for friend groups. Works in the browser, installs to your
              home screen.
            </p>
          </div>
          <LandingDemo />
        </section>

        <section className="border-t border-line py-12">
          <h2 className="font-display text-[28px] font-bold tracking-tight">
            Built for how groups in India actually split money
          </h2>
          <div className="mt-2">
            {FACTS.map((fact) => (
              <div
                key={fact.title}
                className="grid gap-1.5 border-b border-line py-6 sm:grid-cols-[340px_1fr] sm:gap-10"
              >
                <h3 className="text-[17px] font-semibold leading-snug">{fact.title}</h3>
                <p className="max-w-[62ch] leading-relaxed text-muted">{fact.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="pb-20 pt-4">
          <div className="rounded-[28px] px-6 py-8 text-navy sm:px-10" style={{ background: "#FFB400" }}>
            <h2 className="max-w-[20ch] font-display text-[32px] font-extrabold leading-tight tracking-tight sm:text-[40px]">
              Your next group expense takes ten seconds.
            </h2>
            <p className="mt-3 max-w-[52ch] text-[17px] leading-relaxed text-navy/75">
              Name the group, share the link on WhatsApp, add the first
              expense. That is the whole setup.
            </p>
            <Link
              href="/app?new=1"
              className="mt-6 inline-flex h-[52px] items-center rounded-[14px] bg-navy px-7 font-semibold text-white transition active:translate-y-px"
            >
              Start a group
            </Link>
          </div>
        </section>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-line py-8 text-sm text-muted">
        <Logo size={22} />
        <nav className="flex flex-wrap gap-x-6 gap-y-2">
          <Link href="/privacy" className="hover:text-ink">Privacy</Link>
          <Link href="/terms" className="hover:text-ink">Terms</Link>
          <a href="mailto:hello@tabsy.app" className="hover:text-ink">Contact</a>
        </nav>
        <p>Rates by <a className="underline" href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Exchange Rate API</a></p>
      </footer>
    </div>
  );
}
