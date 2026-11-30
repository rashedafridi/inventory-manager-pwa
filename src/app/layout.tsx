import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/contexts/AuthContext";
import AuthGuard from "@/components/auth/AuthGuard";
import SyncRuntime from "@/components/sync/SyncRuntime";
import SyncStatus from "@/components/sync/SyncStatus";
import PwaRuntime from "@/components/pwa/PwaRuntime";
import NotificationRuntime from "@/components/notifications/NotificationRuntime";


const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Inventory Manager",
  // applicationName: "Inventory Manager",
  // description: "Manage products, batches and stock movements, even when offline.",
  manifest: "/manifest.webmanifest",
  // icons: { apple: "/icon/web-app-manifest-192x192.png" },
  // appleWebApp: { capable: true, statusBarStyle: "default", title: "Inventory" },
};

export const viewport: Viewport = {
  themeColor: "#f59e0b",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
      <Suspense fallback={<div>Loading...</div>}>
        <AuthProvider>
          <SyncRuntime />
          <PwaRuntime />
          <NotificationRuntime />
          <SyncStatus />
          <AuthGuard>
            {children}
          </AuthGuard>
        </AuthProvider>
        </Suspense>
      </body>

      {/* <body className="min-h-full flex flex-col">
        <AuthProvider>
          {children}
        </AuthProvider>
      </body> */}
      {/* <body className="min-h-full flex flex-col">{children}</body> */}
    </html>
  );
}
