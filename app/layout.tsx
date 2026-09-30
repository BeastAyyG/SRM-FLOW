import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "./providers";

import { Header } from "@/components/ui/header";
import DemoBar from "@/components/demo/demo-bar";

import { CURRENT_DOMAIN } from "@/lib/url-config";

export const metadata: Metadata = {
  title: {
    default: "SRM FLOW - SRM AP Campus Reporting",
    template: "%s | SRM FLOW"
  },
  description: "AI-Powered Campus Reporting for SRM AP Kattankulathur. Report hostel water, mess food, gas leaks and other campus issues instantly with AI and Geo-tagging.",
  applicationName: "SRM FLOW",
  authors: [{ name: "SRM FLOW Team" }],
  keywords: ["campus", "reporting", "ai", "SRM AP", "Kattankulathur", "facilities"],
  manifest: "/manifest.json",
  metadataBase: new URL(CURRENT_DOMAIN),
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: CURRENT_DOMAIN,
    title: "SRM FLOW - AI Campus Reporting for SRM AP",
    description: "Report a campus issue with a photo, get it routed to the officer who owns it, and follow it to a closed ticket with proof.",
    siteName: "SRM FLOW",
    images: [
      {
        url: "/logo.png",
        width: 1200,
        height: 630,
        alt: "SRM FLOW App Interface",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "SRM FLOW - SRM AP Campus Reporting",
    description: "Report a campus issue with a photo and follow it to a closed ticket with proof.",
    images: ["/logo.png"],
    creator: "@dhaal_app",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "SRM FLOW",
  },
};

export const viewport = {
  themeColor: "#dc2626",
  width: "device-width",
  initialScale: 1,
  // maximumScale / userScalable were pinned to block zooming. Pinch-zoom is how a low-vision
  // reader uses this app; a layout that breaks when text doubles is the cost to fix, not a
  // reason to take the control away.
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Providers>
          <div className="flex flex-col min-h-screen">
            <Header />
            <a
              href="#main"
              className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[var(--brand)] focus:text-white focus:text-sm focus:font-semibold"
            >
              Skip to content
            </a>
            <main id="main" className="flex-1">
              {children}
            </main>
            <DemoBar />
          </div>
        </Providers>
      </body>
    </html>
  );
}
