import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "flag-icons/css/flag-icons.min.css";
import "./globals.css";
import { staffSession } from "@/lib/staff";
import { Header } from "@/components/layout/Header";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Golden Sky Wave",
  description: "Golden Sky Wave - Hotel Management System",
  icons: {
    icon: "/icons/icon.png",
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "dark",
  themeColor: "#191f26",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const actor = await staffSession();
  const initialTime = Date.now();
  return (
    <html lang="en" className="dark">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <Header initialTime={initialTime} staff={actor ? {
          name: actor.firstName + " " + actor.lastName, level: actor.level, change: actor.mustChangePassword,
          remaining: Math.max(0, actor.deadline - initialTime),
        } : null} />
        {children}
      </body>
    </html>
  );
}
