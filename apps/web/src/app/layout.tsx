import type { Metadata } from "next";
import { cookies } from "next/headers";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import "./product.css";
import "./operations.css";
import "./agency.css";

export const metadata: Metadata = {
  title: { default: "ISHA-B1", template: "%s · ISHA-B1" },
  description: "Agency workspace for ISHA-B1.",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const theme = (await cookies()).get("isha-theme")?.value;

  return (
    <html lang="en" data-theme={theme === "light" || theme === "dark" ? theme : undefined}
      className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>
        <a href="#main" className="skip-link">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
