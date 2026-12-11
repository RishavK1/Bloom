import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { createSharesService } from "@/lib/shares";
import { SharedSource } from "@/components/shared-source";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
    title: "Shared source | Bloom",
    description: "A read-only source snapshot shared from Bloom.",
    robots: { index: false, follow: false, nocache: true },
};

export default async function SharedVersion({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const share = await createSharesService(prisma).read(token);
    if (!share) notFound();
    return (
        <main className="mx-auto flex h-dvh w-full max-w-7xl flex-col gap-4 p-4 md:p-8">
            <header className="space-y-2">
                <p className="text-sm font-medium">Bloom</p>
                <h1 className="break-words text-2xl font-semibold">{share.title}</h1>
                <p className="max-w-2xl text-sm">
                    Read-only source snapshot. This is not a deployed website.
                    The link expires on {share.expiresAt.toISOString().slice(0, 10)} (UTC).
                </p>
                {(!share.snapshotComplete || share.omittedFiles > 0) && (
                    <p className="max-w-2xl text-sm">
                        This snapshot is partial or has excluded files. Dependencies, secrets,
                        build output and binary assets are not included.
                    </p>
                )}
            </header>
            <SharedSource files={share.files} />
        </main>
    );
}
