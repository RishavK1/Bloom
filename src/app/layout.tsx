import type { Metadata } from "next";
import {ClerkProvider} from "@clerk/nextjs";
import "./globals.css";
import { TRPCReactProvider } from "@/trpc/client";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "next-themes";
import { SiteAnalytics } from "@/components/site-analytics";

export const metadata: Metadata = {
  title: "Bloom - Build Apps with AI",
  description: "Create apps and websites by chatting with AI. Transform your ideas into reality with Bloom.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkProvider
    appearance={{
      variables:{
        colorPrimary: "#C96342",
      }
    }}
    >
    <TRPCReactProvider>
    <html lang="en" suppressHydrationWarning>
      <body
        className="antialiased"
      >
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <Toaster />
        {children}
        </ThemeProvider>
        <SiteAnalytics />
      </body>
    </html>
    </TRPCReactProvider>
    </ClerkProvider>
  ); 
}
