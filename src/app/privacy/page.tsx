import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/primitives";

export const metadata: Metadata = { title: "Privacy policy", robots: { index: true } };

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-[720px] px-5 py-8">
      <Link href="/" aria-label="Tabsy home"><Logo size={26} /></Link>
      <h1 className="mt-10 font-display text-[36px] font-extrabold tracking-tight">Privacy policy</h1>
      <p className="mt-3 rounded-[14px] bg-surface2 px-4 py-3 text-sm text-muted">
        Draft, pending legal review under India&rsquo;s Digital Personal Data
        Protection Act. This page describes what Tabsy is built to do; it is
        not yet a final legal document.
      </p>
      <div className="mt-8 space-y-6 leading-relaxed text-ink/90">
        <section>
          <h2 className="font-display text-xl font-bold">What we collect</h2>
          <p className="mt-2">Your name, username and email address when you create an account, the groups you create or join, and the expenses and settlements recorded in them. Placeholder members added by name hold only that name. Your password is handled by our authentication provider (Supabase), which stores it only as a salted bcrypt hash; Tabsy itself never stores your password and cannot see it. Your username is a public handle shown to your groupmates. We do not collect your contacts, location, or payment credentials, and Tabsy never holds or moves money.</p>
        </section>
        <section>
          <h2 className="font-display text-xl font-bold">Who can see it</h2>
          <p className="mt-2">Group data is visible only to active members of that group. Your payment handles, if you add them (UPI ID, Venmo username, Cash App $cashtag), are visible only to your groupmates so they can pay you. Invite links show the group name, its emoji, who invited you, how many members it has, and the names of people added to the group who have not joined yet, so the right person can claim their spot. Settle links — sent to someone added by name so they can pay without an account — show only that person&rsquo;s name, the one person they owe in that group, the amount, and that person&rsquo;s payment handles. When they tap &ldquo;I&rsquo;ve paid&rdquo; it creates a pending claim that the receiver must confirm before any balance changes; pending claims are visible to the group like other settlements. Settle links expire after 7 days and can be revoked by whoever created them or the group owner.</p>
        </section>
        <section>
          <h2 className="font-display text-xl font-bold">Analytics</h2>
          <p className="mt-2">Tabsy does not run third-party analytics or advertising trackers. The database has a product-events table designed to count anonymous events such as &ldquo;a group was created&rdquo; (no names, emails, amounts, or free text), but the app does not send those events yet; if that changes, this page will say so first.</p>
        </section>
        <section>
          <h2 className="font-display text-xl font-bold">Your controls</h2>
          <p className="mt-2">You can export your group data as CSV from your profile at any time. You can delete your account yourself from the You tab: your profile (name, username, email, payment handles), sign-in credentials and invite links you created are permanently deleted. Expense and settlement records you took part in remain in their groups under &ldquo;Deleted user&rdquo; so everyone else&rsquo;s balances stay correct; they no longer identify you. Synced contacts (names and phone numbers you pick or paste) are stored only in your browser and never uploaded; remove them any time from the People tab. Groups left over from the old device-only mode stay on the device until you import or delete them.</p>
        </section>
        <section>
          <h2 className="font-display text-xl font-bold">Grievances and contact</h2>
          <p className="mt-2">Write to <a className="underline" href="mailto:aatifahmedsheikh@gmail.com">aatifahmedsheikh@gmail.com</a> for any privacy question or complaint. We aim to respond within seven working days.</p>
        </section>
      </div>
    </main>
  );
}
