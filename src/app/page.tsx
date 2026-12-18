import Link from "next/link";
import { Logo } from "@/components/primitives";
import { LandingDemo } from "@/components/landing-demo";
import { Reveal } from "@/components/landing/motion";
import { ExpenseTicker } from "@/components/landing/ticker";
import { CurrencyWidget, SettleWidget, SplitWidget } from "@/components/landing/widgets";
import { StickyCta } from "@/components/landing/sticky-cta";
import { SessionCta } from "@/components/landing/session-cta";
import { ThemeToggle } from "@/components/theme-toggle";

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
    body: "Name it Flat 402 or Goa Trip, pick a colour, add people by name — they do not need the app yet. Share the invite link on WhatsApp whenever they are ready to join the group.",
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
    title: "Unlimited expenses. No ads. No paywall.",
    body: "No daily expense cap on the day your trip produces twelve bills, no ads between you and your balances, and search, charts and multi-currency are not locked behind a subscription. Everything Tabsy does is free for friend groups.",
  },
  {
    title: "Friends can settle without an account",
    body: "Add Sana by name today. When it is time to settle, send her a settle link: she sees only what she owes, pays over UPI, Venmo or Cash App, and taps \u201cI have paid\u201d. You confirm, the balance clears — she never had to download anything.",
  },
  {
    title: "Tabsy records payments. It never holds money",
    body: "No wallet, no balance to withdraw, nothing to trust us with. Tabsy keeps the record straight; the money moves between you and your friends, over UPI.",
  },
];

export default function LandingPage() {
  return (
    <div>
      <header className="sticky top-0 z-40 border-b border-line bg-page pt-[env(safe-area-inset-top)]">
        {/* One line at 360-390px: icon-only logo below 431px (the wordmark
            plus "Continue as <name>" plus both CTAs cannot share 360px),
            tighter padding/type, no wrapping anywhere. */}
        <div className="mx-auto flex w-full max-w-[1120px] flex-nowrap items-center justify-between gap-2 px-4 py-3 sm:px-8">
        <span className="shrink-0 [&_.font-display]:max-[430px]:hidden">
          <Logo size={30} />
        </span>
        <nav className="flex min-w-0 flex-nowrap items-center gap-1.5 sm:gap-3">
          <a
            href="#demo"
            className="hidden h-11 items-center whitespace-nowrap rounded-full px-4 font-medium text-ink sm:inline-flex"
          >
            Try the demo
          </a>
          <ThemeToggle />
          <SessionCta />
          <Link
            href="/login?mode=signup&next=/app%3Fnew%3D1"
            className="inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-full bg-mango px-4 text-[15px] font-semibold text-navy transition active:translate-y-px sm:px-5 sm:text-base"
          >
            Start a group
          </Link>
        </nav>
        </div>
      </header>

      <div className="mx-auto w-full max-w-[1120px] px-5 sm:px-8">
      <main>
        {/* What Tabsy is */}
        <section className="grid items-center gap-12 pb-14 pt-6 sm:pt-10 lg:grid-cols-[1fr_430px] lg:gap-16">
          <div>
            <h1 className="max-w-[13ch] font-display text-[46px] font-extrabold leading-[1.02] tracking-tight sm:text-[68px]">
              Split the spend.{" "}
              <span className="relative inline-block">
                Keep the friendship.
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-1 -z-10 h-[0.32em] rounded-full"
                  style={{ background: "#FFB400" }}
                />
              </span>
            </h1>
            <p className="mt-5 max-w-[52ch] text-[19px] leading-relaxed text-muted">
              Tabsy is a shared-expense app for flatmates, trips and dinners in
              India. Add an expense in seconds, see exactly who owes whom, and
              settle over UPI — without the awkward follow-up message.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/login?mode=signup&next=/app%3Fnew%3D1"
                className="inline-flex h-[52px] items-center rounded-[14px] bg-mango px-7 text-base font-semibold text-navy transition active:translate-y-px"
              >
                Start a group
              </Link>
              <a
                href="#demo"
                className="inline-flex h-[52px] items-center rounded-[14px] border-[1.5px] border-ink px-7 text-base font-semibold text-ink transition active:translate-y-px"
              >
                Play with the widgets
              </a>
            </div>
            <p className="mt-4 text-sm text-muted">
              <strong className="font-semibold text-ink">
                Unlimited expenses. No ads. No paywall.
              </strong>{" "}
              Username and password — no email codes. Friends without the
              app settle from a link, no account needed. Works in the
              browser, installs to your home screen.
            </p>
            <p className="mt-6 text-sm font-medium text-muted">
              The phone is live — tap a preset and watch the balances move.
            </p>
          </div>
          <div className="relative mx-auto w-full max-w-[430px]">
            <div
              aria-hidden="true"
              className="absolute -right-4 -top-4 h-28 w-28 rounded-[28px] sm:-right-7 sm:-top-7"
              style={{ background: "#FFB400" }}
            />
            <div
              aria-hidden="true"
              className="absolute -bottom-5 -left-4 h-24 w-24 rounded-full sm:-left-7"
              style={{ background: "#FF7A9E" }}
            />
            <div className="relative rounded-[38px] border-[3px] border-navy bg-navy p-2 shadow-[0_32px_64px_-24px_rgba(20,33,61,0.45)]">
              <div className="overflow-hidden rounded-[30px]">
                <LandingDemo />
              </div>
            </div>
          </div>
        </section>

        <ExpenseTicker />

        {/* What we are solving */}
        <Reveal>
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

        </Reveal>

        {/* How to use it */}
        <Reveal>
        <section className="border-t border-line py-12">
          <h2 className="font-display text-[28px] font-bold tracking-tight">
            How Tabsy works
          </h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2">
            {STEPS.map((step, index) => (
              <li
                key={step.title}
                className="rounded-[20px] border border-line bg-surface p-5 sm:p-6"
              >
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
          <h3 className="mt-12 font-display text-[22px] font-bold tracking-tight">
            Good to know before you start
          </h3>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {FACTS.map((fact, index) => (
              <div
                key={fact.title}
                className={`rounded-[20px] p-5 sm:p-6 ${
                  index === 0 ? "bg-navy text-white" : "text-navy"
                }`}
                style={index === 0 ? undefined : { background: "#FFB400" }}
              >
                <h4 className="text-[17px] font-semibold leading-snug">{fact.title}</h4>
                <p
                  className={`mt-1.5 leading-relaxed ${
                    index === 0 ? "text-white/75" : "text-navy/85"
                  }`}
                >
                  {fact.body}
                </p>
              </div>
            ))}
          </div>
        </section>

        </Reveal>

        {/* Live demo widgets */}
        <section id="demo" className="scroll-mt-24 border-t border-line py-12">
          <Reveal>
            <h2 className="font-display text-[28px] font-bold tracking-tight">
              Try it right here
            </h2>
            <p className="mt-3 max-w-[62ch] leading-relaxed text-muted">
              Three pieces of the real product, running on the same money
              maths as the app. Made-up people, made-up amounts — nothing
              here is saved, and no account is needed.
            </p>
          </Reveal>
          <div className="mt-8 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            <Reveal delay={0} className="h-full">
              <SplitWidget />
            </Reveal>
            <Reveal delay={90} className="h-full">
              <CurrencyWidget />
            </Reveal>
            <Reveal delay={180} className="h-full md:col-span-2 xl:col-span-1">
              <SettleWidget />
            </Reveal>
          </div>
          <Reveal>
            <p className="mt-8 max-w-[62ch] leading-relaxed text-muted">
              The real app keeps your groups synced across phones, invites
              friends by link, and settles over UPI.
            </p>
            <Link
              href="/login"
              className="mt-5 inline-flex h-[52px] items-center rounded-[14px] bg-mango px-7 text-base font-semibold text-navy transition active:translate-y-px"
            >
              Sign in to start yours
            </Link>
          </Reveal>
        </section>

        <section className="pb-20 pt-4">
          <div className="rounded-[28px] px-6 py-8 text-navy sm:px-10" style={{ background: "#FFB400" }}>
            <h2 className="max-w-[20ch] font-display text-[32px] font-extrabold leading-tight tracking-tight sm:text-[40px]">
              Your next group expense takes ten seconds.
            </h2>
            <p className="mt-3 max-w-[52ch] text-[17px] leading-relaxed text-navy/85">
              Name the group, share the link on WhatsApp, add the first
              expense. That is the whole setup.
            </p>
            <Link
              href="/login?mode=signup&next=/app%3Fnew%3D1"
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
          <a href="mailto:aatifahmedsheikh@gmail.com" className="hover:text-ink">Contact</a>
        </nav>
        <p>Rates by <a className="underline" href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Exchange Rate API</a></p>
      </footer>
      </div>
      <StickyCta />
    </div>
  );
}
