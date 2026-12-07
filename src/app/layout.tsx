import { AntdRegistry } from "@ant-design/nextjs-registry";
import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";

import { Providers } from "./providers";
import "./globals.css";
import "./motion.css";

const inter = Inter({ variable: "--font-sans", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Team Finance", template: "%s · Team Finance" },
  description: "Money in and out, by member and by month.",
};

// Dark throughout: the browser's own scrollbars, inputs and bar match.
export const viewport: Viewport = { themeColor: "#0a0f1d", colorScheme: "dark" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="tw-app">
        {/* SSR for antd's cssinjs styles: without it the first paint is
            unstyled and then snaps into place. */}
        <AntdRegistry>
          <Providers>{children}</Providers>
        </AntdRegistry>
      </body>
    </html>
  );
}
