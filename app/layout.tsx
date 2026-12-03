import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Notepad Web",
  description: "A local-first, browser-based Notepad++ rewrite",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
