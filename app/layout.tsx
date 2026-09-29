import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

import { Header } from "@/components/ui/header";
import DemoBar from "@/components/demo/demo-bar";

const inter = Inter({ subsets: ["latin"] });

import { CURRENT_DOMAIN } from "@/lib/url-config";

export const metadata: Metadata = {
  title: {
    default: "Dhaal - SRM AP Campus Reporting",
    template: "%s | Dhaal"
  },
  description: "AI-Powered Campus Reporting for SRM AP Kattankulathur. Report hostel water, mess food, gas leaks and other campus issues instantly with AI and Geo-tagging.",
  applicationName: "Dhaal",
  authors: [{ name: "Dhaal Team" }],
  keywords: ["campus", "reporting", "ai", "SRM AP", "Kattankulathur", "facilities"],
  manifest: "/manifest.json",
  metadataBase: new URL(CURRENT_DOMAIN),
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: CURRENT_DOMAIN,
    title: "Dhaal - AI Campus Reporting for SRM AP",
    description: "Report a campus issue with a photo, get it routed to the officer who owns it, and follow it to a closed ticket with proof.",
    siteName: "Dhaal",
    images: [
      {
        url: "/logo.png",
        width: 1200,
        height: 630,
        alt: "Dhaal App Interface",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Dhaal - SRM AP Campus Reporting",
    description: "Report a campus issue with a photo and follow it to a closed ticket with proof.",
    images: ["/logo.png"],
    creator: "@dhaal_app",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Dhaal",
  },
};

export const viewport = {
  themeColor: "#ef4444",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={inter.className}>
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
