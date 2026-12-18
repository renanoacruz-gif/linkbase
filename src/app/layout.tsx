import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "LinkBase", template: "%s · LinkBase" },
  description: "LinkBase — Meu conhecimento, organizado.",
  manifest: "/manifest.webmanifest",
  applicationName: "LinkBase",
  appleWebApp: { capable: true, title: "LinkBase", statusBarStyle: "black-translucent" },
  icons: { icon: [{ url: "/icons/icon-192.png", sizes: "192x192" }, { url: "/icons/favicon.svg", type: "image/svg+xml" }], apple: "/icons/apple-touch-icon.png" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#070708" }, { media: "(prefers-color-scheme: light)", color: "#F4F6F4" }],
};

// Segue o claro/escuro do sistema por padrão (HIG › Dark Mode); a escolha manual em Configurações continua valendo.
const themeInit = `try{var t=localStorage.getItem('lb.theme')||'system';document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='system'}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" data-theme="system" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;1,400&family=Source+Sans+3:wght@400;600&family=Silkscreen&display=swap" />
      </head>
      <body>{children}</body>
    </html>
  );
}
