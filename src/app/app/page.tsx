import type { Metadata } from "next";
import { Suspense } from "react";
import { TabsyApp } from "@/components/app/tabsy-app";

export const metadata: Metadata = {
  title: "Your groups",
  robots: { index: false, follow: false },
};

export default function AppPage() {
  return (
    <Suspense>
      <TabsyApp />
    </Suspense>
  );
}
