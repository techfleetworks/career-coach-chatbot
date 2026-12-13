import type { Metadata } from "next";
import * as React from "react";
import Providers from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tech Fleet Career Coach",
  description:
    "A career coach grounded only in trusted O*NET and BLS data — cited answers, honest when it doesn't know.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
