import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./styles.css";

export const metadata: Metadata = {
  title: "CodeScope — Static Architecture & Request Flow Workbench",
  description:
    "Map public or connected private GitHub repositories with source-backed request flows, Express middleware chains, and Prisma models at a pinned commit.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
