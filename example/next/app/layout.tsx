import type { Metadata } from "next";
import "./style.css";

export const metadata: Metadata = {
  title: "Next Proxy Chain Playground",
  description: "Inspect a real Next.js proxy chain in action.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
