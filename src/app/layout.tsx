import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SPC Tic-Tac-Toe — every win logged on chain",
  description:
    "A tic-tac-toe game where every winner is recorded in a smart contract on SierpinskiChain. Hosted on Fractal.",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-background text-foreground antialiased">{children}</body>
    </html>
  );
}
