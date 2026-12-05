import type { ReactNode } from "react";
import "./styles.css";
import "./url-import.css";
import "./creator.css";
export const metadata = { referrer: "no-referrer" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
