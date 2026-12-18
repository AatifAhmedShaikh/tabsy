import type { Metadata } from "next";
import { Suspense } from "react";
import { TabsyApp } from "@/components/app/tabsy-app";
import { AppSkeleton } from "@/components/app/app-skeleton";

export const metadata: Metadata = {
  title: "Your groups",
  robots: { index: false, follow: false },
};

export default function AppPage() {
  return (
    <Suspense fallback={<AppSkeleton />}>
      <TabsyApp />
    </Suspense>
  );
}
