import { useState } from "react";
import type { Fragment } from "@prisma/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useTRPC } from "@/trpc/client";

export function VersionActions({ fragment }: { fragment: Fragment }) {
    const trpc = useTRPC();
    const client = useQueryClient();
    const [open, setOpen] = useState(false);
    const [consent, setConsent] = useState(false);
    const [link, setLink] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [error, setError] = useState("");
    const input = { fragmentId: fragment.id };
    const status = useQuery(trpc.fragments.shareStatus.queryOptions(input, { enabled: open }));
    const create = useMutation(trpc.fragments.createShare.mutationOptions({
        onSuccess: (data) => {
            setLink(new URL(data.path, window.location.origin).href);
            setCopied(false);
            void client.invalidateQueries(trpc.fragments.shareStatus.queryOptions(input));
        },
    }));
    const revoke = useMutation(trpc.fragments.revokeShare.mutationOptions({
        onSuccess: () => {
            setLink(null);
            setConsent(false);
            void client.invalidateQueries(trpc.fragments.shareStatus.queryOptions(input));
        },
    }));
    const download = async () => {
        setError("");
        setExporting(true);
        try {
            const response = await fetch(`/api/fragments/${encodeURIComponent(fragment.id)}/export`);
            if (!response.ok) throw new Error("Source export failed. Please try again.");
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = "bloom-source.zip";
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Source export failed.");
        } finally { setExporting(false); }
    };
    const pending = create.isPending || revoke.isPending;
    const failure = error || create.error?.message || revoke.error?.message || status.error?.message;
    return (
        <section className="shrink-0 border-b" aria-label="Selected version actions">
            <div className="flex flex-wrap items-center gap-2 px-4 py-2">
                <p className="min-w-0 flex-1 truncate text-sm font-medium" title={fragment.title}>{fragment.title}</p>
                <Button variant="outline" size="sm" className="min-h-11 md:min-h-8" onClick={download} disabled={exporting}>
                    {exporting ? "Exporting…" : "Export ZIP"}
                </Button>
                <Button variant="outline" size="sm" className="min-h-11 md:min-h-8" aria-expanded={open} onClick={() => setOpen(!open)}>
                    Share source
                </Button>
            </div>
            {open && (
                <div className="max-h-[50dvh] space-y-3 overflow-y-auto border-t p-4">
                    <p className="max-w-2xl text-sm">
                        Anyone with this link can read and copy this version&apos;s source for 30 days.
                        Chat history is not shared. This does not deploy the website.
                        Review your source for embedded secrets first. A new link replaces the previous one.
                    </p>
                    <label className="flex min-h-11 max-w-2xl items-center gap-3 text-sm">
                        <input type="checkbox" className="accent-primary" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                        I want to share this source with anyone who has the link.
                    </label>
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" className="min-h-11 md:min-h-8" disabled={!consent || pending || status.isPending || status.isError}
                            onClick={() => { setError(""); create.mutate({ ...input, allowSourceSharing: true }); }}>
                            {create.isPending ? "Creating link…" : status.data?.active ? "Replace share link" : "Create share link"}
                        </Button>
                        {(status.data?.active || link) && (
                            <Button size="sm" variant="outline" className="min-h-11 md:min-h-8" disabled={pending}
                                onClick={() => revoke.mutate(input)}>
                                {revoke.isPending ? "Revoking…" : "Revoke link"}
                            </Button>
                        )}
                    </div>
                    {link && (
                        <div className="flex max-w-2xl flex-wrap items-center gap-2">
                            <label htmlFor="version-share-link" className="text-sm">Share link</label>
                            <input id="version-share-link" className="h-11 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm"
                                value={link} readOnly onFocus={(event) => event.target.select()} />
                            <Button size="sm" variant="outline" className="min-h-11 md:min-h-8" onClick={async () => {
                                try { await navigator.clipboard.writeText(link); setCopied(true); }
                                catch { setError("Could not copy the link. Select and copy it manually."); }
                            }}>{copied ? "Copied" : "Copy link"}</Button>
                        </div>
                    )}
                    <p className="max-w-2xl text-sm">Revocation stops future access through this link. It cannot recall copies already saved.</p>
                </div>
            )}
            {failure && <p role="alert" className="px-4 pb-3 text-sm">{failure}</p>}
        </section>
    );
}
