import Link from "next/link";
import { Logo } from "@/components/primitives";
import { LandingDemo } from "@/components/landing-demo";
import { TAGLINE } from "@/lib/types";

const PROBLEMS = [
  {
    title: "Nobody remembers who paid for what",
    body: "The cab was ₹620, someone covered it, and by Friday three people remember three different amounts. The chat scroll-back settles nothing, so the person who paid quietly eats the difference.",
  },
  {
    title: "Asking for money back feels worse than losing it",
    body: "“Bro, that ₹450 from the Goa trip…” is a message nobody wants to send twice. Small amounts pile up, get awkward, and turn into resentment over money nobody meant to fight about.",
  },
  {
    title: "Spreadsheets die in the group chat",
    body: "One person maintains the sheet, everyone else stops updating it, and rent, Wi-Fi, groceries and the maid's salary end up split by whoever shouts loudest at month-end.",
  },
  {
    title: "Settling is its own chore",
    body: "Even when everyone agrees on the number, paying means finding the right UPI ID, typing the amount, screenshotting the proof, and updating whoever is keeping score. So it waits another week.",
  },
];

const STEPS = [
  {
    title: "Start a group, add friends by name",
    body: "Name it Flat 402 or Goa Trip, pick a colour, add people by name — they do not need the app yet. Share the invite link on WhatsApp whenever they are ready; their history is already there.",
  },
  {
    title: "Add expenses as they happen",
    body: "Amount, what it was for, done — ten seconds at the table. Split equally by default, or exact, percentage and shares when someone ordered the extra starter. Spent in AED or THB on a trip? Enter it in that currency; Tabsy converts and remembers the rate.",
  },
  {
    title: "See exactly who owes whom",
    body: "Every group shows each person's position in plain words, plus the fewest payments that clear everyone. The raw pair-by-pair debts sit underneath, so the maths can always be checked.",
  },
  {
    title: "Settle over UPI, in one tap",
    body: "Tap pay and GPay, PhonePe or Paytm opens with the person and amount filled in. Confirm you paid, the balance clears, and nobody sends the follow-up message. Cash and bank transfers record just as easily.",
  },
];

const FACTS = [
  {
    title: "Friends can be added by name, before they join",
    body: "Add Sana to the Goa group today and record what she owes. When she opens the invite link, her history is already there waiting for her.",
  },
  {
    title: "Tabsy records payments. It never holds money",
    body: "No wallet, no balance to withdraw, nothing to trust us with. Tabsy keeps the record straight; the money moves between you and your friends, over UPI.",
  },
];

export default function LandingPage() {
  return (
    <div className="mx-auto w-full max-w-[1120px] px-5 sm:px-8">
      <header className="flex items-center justify-between py-5">
        <Logo size={30} />
        <nav className="flex items-center gap-2 sm:gap-3">
          <a
            href="#demo"
            className="hidden h-11 items-center rounded-full px-4 font-medium text-ink sm:inline-flex"
          >
            Try the demo
          </a>
          <Link
            href="/login"
            className="inline-flex h-11 items-center rounded-full px-4 font-medium text-ink"
          >
            Sign in
          </Link>
          <Link
            href="/login?next=/app%3Fnew%3D1"
            className="inline-flex h-11 items-center rounded-full bg-mango px-5 font-semibold text-navy transition active:translate-y-px"
          >
            Start a group
          </Link>
        </nav>
      </header>

      <main>
        {/* What Tabsy is */}
        <section className="pb-16 pt-6 sm:pt-12">
          <h1 className="max-w-[14ch] font-display text-[44px] font-extrabold leading-[1.04] tracking-tight sm:text-[64px]">
            {TAGLINE}
          </h1>
          <p className="mt-5 max-w-[52ch] text-[19px] leading-relaxed text-muted">
            Tabsy is a shared-expense app for flatmates, trips and dinners in
            India. Add an expense in seconds, see exactly who owes whom, and
            settle over UPI — without the awkward follow-up message.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/login?next=/app%3Fnew%3D1"
              className="inline-flex h-[52px] items-center rounded-[14px] bg-mango px-7 text-base font-semibold text-navy transition active:translate-y-px"
            >
              Start a group
            </Link>
            <a
              href="#demo"
              className="inline-flex h-[52px] items-center rounded-[14px] border-[1.5px] border-ink px-7 text-base font-semibold text-ink transition active:translate-y-px"
            >
              Try the demo
            </a>
          </div>
          <p className="mt-4 text-sm text-muted">
            Free for friend groups. Sign in with Google or email — no
            password. Works in the browser, installs to your home screen.
          </p>
        </section>

        {/* What we are solving */}
        <section className="border-t border-line py-12">
          <h2 className="font-display text-[28px] font-bold tracking-tight">
            The problem is not the money. It is the awkwardness.
          </h2>
          <p className="mt-3 max-w-[62ch] leading-relaxed text-muted">
            Groups in India split everything — rent, cabs, chai, a villa in
            Goa — and keep score in their heads, chats and screenshots. That
            is where it breaks:
          </p>
          <div className="mt-2">
            {PROBLEMS.map((problem) => (
              <div
                key={problem.title}
                className="grid gap-1.5 border-b border-line py-6 sm:grid-cols-[340px_1fr] sm:gap-10"
              >
                <h3 className="text-[17px] font-semibold leading-snug">{problem.title}</h3>
                <p className="max-w-[62ch] leading-relaxed text-muted">{problem.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* How to use it */}
        <section className="border-t border-line py-12">
          <h2 className="font-display text-[28px] font-bold tracking-tight">
            How Tabsy works
          </h2>
          <ol className="mt-6 grid gap-8 sm:grid-cols-2">
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-mango font-display text-[17px] font-extrabold text-navy"
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                <h3 className="mt-3 text-[17px] font-semibold leading-snug">{step.title}</h3>
                <p className="mt-1.5 max-w-[52ch] leading-relaxed text-muted">{step.body}</p>
              </li>
            ))}
          </ol>
          <div className="mt-4">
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

        {/* Live demo */}
        <section id="demo" className="scroll-mt-6 border-t border-line py-12">
          <div className="grid items-start gap-10 lg:grid-cols-[1fr_460px] lg:gap-16">
            <div className="pt-2 lg:pt-10">
              <h2 className="font-display text-[28px] font-bold tracking-tight">
                Try it right here
              </h2>
              <p className="mt-3 max-w-[48ch] leading-relaxed text-muted">
                This is a live demo with made-up flatmates — add the cab, the
                groceries or the pizza and watch the balances and the
                settle-up plan move. Nothing here is saved, and no account is
                needed.
              </p>
              <p className="mt-3 max-w-[48ch] leading-relaxed text-muted">
                The real app keeps your groups synced across phones, invites
                friends by link, and settles over UPI.
              </p>
              <Link
                href="/login"
                className="mt-6 inline-flex h-[52px] items-center rounded-[14px] bg-mango px-7 text-base font-semibold text-navy transition active:translate-y-px"
              >
                Sign in to start yours
              </Link>
            </div>
            <LandingDemo />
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
              href="/login?next=/app%3Fnew%3D1"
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
          <Link href="/login" className="hover:text-ink">Sign in</Link>
          <Link href="/privacy" className="hover:text-ink">Privacy</Link>
          <Link href="/terms" className="hover:text-ink">Terms</Link>
          <a href="mailto:hello@tabsy.app" className="hover:text-ink">Contact</a>
        </nav>
        <p>Rates by <a className="underline" href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Exchange Rate API</a></p>
      </footer>
    </div>
  );
}
