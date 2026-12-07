"use client";

import { App, ConfigProvider, theme } from "antd";

import { showRipple } from "@/lib/ripple";

/**
 * antd's App wrapper, which is what makes `App.useApp()` work — message and
 * modal calls outside it silently do nothing in v6.
 *
 * Dark only: one indigo accent, slate surfaces, soft corners. The same
 * values are CSS variables in globals.css, for inline styles that antd
 * tokens cannot reach.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ConfigProvider
      wave={{ showEffect: showRipple }}
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: "#6366f1",
          colorInfo: "#6366f1",
          colorLink: "#818cf8",
          colorError: "#ef4444",
          colorSuccess: "#22c55e",
          colorWarning: "#f59e0b",
          colorText: "#e7ebf5",
          colorTextSecondary: "#8f99b3",
          colorTextTertiary: "#6b7591",
          colorBorder: "#29344f",
          colorBorderSecondary: "#1d2640",
          colorBgBase: "#0a0f1d",
          colorBgLayout: "#0a0f1d",
          colorBgContainer: "#111729",
          colorBgElevated: "#182036",
          // Tooltips: a neutral slate rather than the blue antd derives from the base.
          colorBgSpotlight: "#29344f",
          // Disabled fields: the same slate, not a derived blue.
          colorBorderDisabled: "#29344f",
          borderRadius: 10,
          borderRadiusLG: 14,
          fontFamily:
            'var(--font-sans), -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        },
        components: {
          Button: {
            controlHeight: 34,
            fontWeight: 500,
            primaryShadow: "0 6px 16px -8px rgba(99, 102, 241, 0.7)",
          },
          Select: { controlHeight: 34 },
          Segmented: { itemSelectedColor: "#e7ebf5", itemSelectedBg: "#29344f", trackBg: "#0d1325" },
          Modal: { titleFontSize: 17, contentBg: "#141b2f", headerBg: "#141b2f", footerBg: "#141b2f" },
          Table: { headerBg: "#141b2f", headerColor: "#8f99b3", rowHoverBg: "#161e36" },
          Card: { headerFontSize: 15 },
        },
      }}
    >
      <App>{children}</App>
    </ConfigProvider>
  );
}
