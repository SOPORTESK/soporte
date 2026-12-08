import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { AuthStateProvider } from "@/components/auth-state-provider";
import { SplashScreen } from "@/components/splash-screen";
import { Toaster } from "sonner";


const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: "Chat Sekunet - Atención al cliente",
  description: "Plataforma premium de atención al cliente con chat omnicanal",
  icons: { icon: "/icon-app-512.png", apple: "/icon-premium-180.png" },
  manifest: "/manifest-app.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Chat Sekunet",
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
};

export const viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#01081a" },
    { media: "(prefers-color-scheme: dark)",  color: "#01081a" }
  ],
  viewportFit: "cover" as const,
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" suppressHydrationWarning className={inter.variable}>
      <head>
        <link rel="apple-touch-icon" href="/icon-premium-180.png" />
        <link rel="apple-touch-startup-image" media="(orientation: portrait)" href="/splash-mobile.png" />
        <link rel="apple-touch-startup-image" media="(orientation: landscape)" href="/splash-desktop.png" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
try{if(sessionStorage.getItem('splash_shown')==='1'||location.pathname.indexOf('/popout')===0||navigator.userAgent.indexOf('Electron')!==-1){document.documentElement.classList.add('splash-dismissed');}}catch(e){}
(function() {
  function handleStale() {
    try {
      var k = 'sek_last_stale_reload';
      var last = parseInt(sessionStorage.getItem(k) || '0', 10);
      var now = Date.now();
      if (now - last > 5000) {
        sessionStorage.setItem(k, now.toString());
        window.location.reload();
      }
    } catch(e) { window.location.reload(); }
  }
  window.addEventListener('error', function(e) {
    if (!e) return;
    var msg = (e.message || '') + ' ' + (e.filename || '');
    if (msg.indexOf('Loading chunk') !== -1 ||
        msg.indexOf('ChunkLoadError') !== -1 ||
        msg.indexOf('Failed to fetch dynamically imported module') !== -1 ||
        msg.indexOf('entryCSSFiles') !== -1 ||
        msg.indexOf('Cannot read properties of undefined') !== -1 ||
        msg.indexOf('Cannot read properties of null (reading') !== -1) {
      handleStale();
    }
  });
  window.addEventListener('unhandledrejection', function(e) {
    if (!e || !e.reason) return;
    var msg = (e.reason.message || '') + ' ' + (e.reason.stack || '');
    if (msg.indexOf('Loading chunk') !== -1 ||
        msg.indexOf('ChunkLoadError') !== -1 ||
        msg.indexOf('entryCSSFiles') !== -1 ||
        msg.indexOf('Failed to fetch dynamically imported module') !== -1) {
      handleStale();
    }
  });
})();`,
          }}
        />
      </head>
      <body className="font-sans">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-brand-700 focus:text-white focus:px-4 focus:py-2 focus:rounded-md">
          Saltar al contenido
        </a>
        <ThemeProvider>
          <AuthStateProvider>
            <SplashScreen />
            {children}
            <Toaster richColors position="top-right" closeButton />
          </AuthStateProvider>
        </ThemeProvider>
        <script
          dangerouslySetInnerHTML={{
            __html: `
if('serviceWorker' in navigator){
  navigator.serviceWorker.getRegistrations().then(function(regs){
    regs.forEach(function(r){
      if(r.active && r.active.scriptURL && !r.active.scriptURL.endsWith('/sw-app.js')){
        r.unregister();
      }
    });
  });
  caches.keys().then(function(names){
    names.forEach(function(n){
      if(n.indexOf('sekunet-app')===-1) caches.delete(n);
    });
  });
  navigator.serviceWorker.register('/sw-app.js').catch(function(){});
}`,
          }}
        />
      </body>
    </html>
  );
}
