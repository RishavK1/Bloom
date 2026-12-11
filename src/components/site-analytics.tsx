"use client";
import { usePathname } from "next/navigation";
import { Analytics } from "@vercel/analytics/next";

export function SiteAnalytics() {
    const pathname = usePathname();
    // Capability tokens do not belong in analytics event URLs.
    if (pathname.startsWith("/share/")) return null;
    return <Analytics beforeSend={(event) => {
        try {
            return new URL(event.url).pathname.startsWith("/share/") ? null : event;
        } catch { return null; }
    }} />;
}
