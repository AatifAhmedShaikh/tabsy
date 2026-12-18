import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Logo, PrimaryButton, SecondaryButton, Chip, Avatar, inputClass } from "@/components/primitives";
import { GROUP_COLORS } from "@/lib/types";

export const metadata: Metadata = {
  title: "Design system",
  robots: { index: false, follow: false },
};

export default function DesignPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main className="mx-auto w-full max-w-[880px] px-5 py-10">
      <Logo size={30} />
      <h1 className="mt-8 font-display text-[36px] font-extrabold tracking-tight">Design tile</h1>
      <p className="mt-2 text-muted">Tokens and components as built. Development only.</p>

      <h2 className="mt-10 font-display text-xl font-bold">Type</h2>
      <div className="mt-3 space-y-2">
        <p className="amount text-[56px] font-extrabold leading-none">₹4,280</p>
        <p className="font-display text-[28px] font-bold">Goa Trip, six people</p>
        <p className="text-[17px]">Riya paid, you owe ₹600 for dinner at the beach shack.</p>
        <p className="text-sm text-muted">Small text stays sentence case and plain.</p>
      </div>

      <h2 className="mt-10 font-display text-xl font-bold">Group colours</h2>
      <div className="mt-3 grid grid-cols-4 gap-3">
        {GROUP_COLORS.map((c) => (
          <div key={c.value} className="rounded-[16px] px-4 py-5 text-navy" style={{ background: c.value }}>
            <p className="font-semibold">{c.name}</p>
            <p className="text-[13px] text-navy/85">{c.value}</p>
          </div>
        ))}
      </div>

      <h2 className="mt-10 font-display text-xl font-bold">Buttons and inputs</h2>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <PrimaryButton>Add expense</PrimaryButton>
        <SecondaryButton>Settle up</SecondaryButton>
        <Chip active>Flat</Chip>
        <Chip>Trip</Chip>
      </div>
      <input className={`${inputClass} mt-4 max-w-sm`} placeholder="Group name, like Flat 402" />

      <h2 className="mt-10 font-display text-xl font-bold">Avatars</h2>
      <div className="mt-3 flex gap-2">
        <Avatar member={{ id: "you", name: "You", isYou: true }} size={44} />
        <Avatar member={{ id: "riya", name: "Riya Sharma" }} size={44} />
        <Avatar member={{ id: "sana", name: "Sana", placeholder: true }} size={44} />
      </div>

      <h2 className="mt-10 font-display text-xl font-bold">Money words</h2>
      <div className="mt-3 space-y-1.5">
        <p className="font-semibold text-owed">You&rsquo;re owed ₹1,23,456.50</p>
        <p className="font-semibold text-owe">You owe ₹600</p>
        <p className="font-medium text-muted">All square</p>
      </div>
    </main>
  );
}
