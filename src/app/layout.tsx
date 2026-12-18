import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";

const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  display: "swap",
});

const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://tabsy-rouge.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Tabsy — Split the spend. Keep the friendship.",
    template: "%s · Tabsy",
  },
  description:
    "Tabsy keeps shared expenses straight for friend groups and flatmates in India. Add an expense in seconds, see who owes whom, and settle over UPI.",
  applicationName: "Tabsy",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32", type: "image/x-icon" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: { capable: true, title: "Tabsy", statusBarStyle: "default" },
  openGraph: {
    title: "Tabsy — Split the spend. Keep the friendship.",
    description:
      "Shared expenses for friend groups and flatmates. Add, split, settle over UPI.",
    type: "website",
    locale: "en_IN",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFB400" },
    { media: "(prefers-color-scheme: dark)", color: "#0F1420" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${bricolage.variable} ${figtree.variable}`} suppressHydrationWarning>
      <body className="min-h-dvh antialiased">
        {children}
        <Toaster position="bottom-center" richColors={false} toastOptions={{ style: { fontFamily: "inherit" } }} />
      </body>
    </html>
  );
}
