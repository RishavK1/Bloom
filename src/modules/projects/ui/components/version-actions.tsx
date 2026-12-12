import { useId, useState } from "react";
import type { Fragment } from "@prisma/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, LinkIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTRPC } from "@/trpc/client";

/** A toolbar trigger only. The sharing UI is portalled, never a workspace row. */
export function VersionActions({ fragment }: { fragment: Fragment }) {
    const trpc = useTRPC();
    const client = useQueryClient();
    const titleId = useId();
    const consentId = useId();
    const linkId = useId();
    const [open, setOpen] = useState(false);
    const [consent, setConsent] = useState(false);
    const [link, setLink] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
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
    const pending = create.isPending || revoke.isPending;
    const failure = error || create.error?.message || revoke.error?.message || status.error?.message;
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button variant="ghost" size="sm" className="h-11 px-3 md:h-8" aria-label="Share source">
                    Share
                </Button>
            </PopoverTrigger>
            <PopoverContent
                align="end" sideOffset={12} aria-labelledby={titleId}
                className="w-96 max-w-[calc(100vw-2rem)] space-y-4 rounded-xl p-5 data-[state=open]:animate-none data-[state=closed]:animate-none"
            >
                <div className="flex items-center justify-between gap-3">
                    <h2 id={titleId} className="text-base font-semibold">Share source</h2>
                    <Button variant="ghost" size="icon" className="size-8" aria-label="Close sharing" onClick={() => setOpen(false)}><XIcon className="size-4" /></Button>
                </div>
                <p className="text-sm leading-relaxed">
                    Give someone read-only access to this version&apos;s code. Your conversation stays private.
                </p>
                <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3">
                    <LinkIcon className="size-4 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                        <p className="text-sm font-medium">{status.isPending ? "Checking link…" : status.data?.active ? "Link enabled" : "Only you have access"}</p>
                        <p className="text-xs leading-relaxed">Links expire after 30 days</p>
                    </div>
                </div>
                {!link && (
                    <label htmlFor={consentId} className="flex min-h-11 cursor-pointer items-start gap-3 text-sm leading-relaxed">
                        <input id={consentId} type="checkbox" className="mt-1 size-4 shrink-0 accent-primary" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                        Anyone with the link may read and copy this source. I have checked it for secrets.
                    </label>
                )}
                {link && (
                    <div className="space-y-2">
                        <label htmlFor={linkId} className="text-sm font-medium">Share link</label>
                        <div className="flex gap-2">
                            <input id={linkId} className="h-10 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm" value={link} readOnly onFocus={(event) => event.target.select()} />
                            <Button size="icon" variant="outline" className="size-10" aria-label={copied ? "Link copied" : "Copy share link"} onClick={async () => {
                                try { await navigator.clipboard.writeText(link); setCopied(true); }
                                catch { setError("Select and copy the link manually."); }
                            }}><CopyIcon className="size-4" /></Button>
                        </div>
                        <p role="status" className="text-xs">{copied ? "Link copied." : "Only people with this link can open it."}</p>
                    </div>
                )}
                {failure && <p role="alert" className="text-sm">{failure}</p>}
                <div className="flex items-center justify-between gap-3 border-t pt-4">
                    {status.data?.active || link ? (
                        <Button size="sm" variant="ghost" disabled={pending} onClick={() => revoke.mutate(input)}>
                            {revoke.isPending ? "Revoking…" : "Revoke link"}
                        </Button>
                    ) : <span className="text-xs">Source only, not a live website</span>}
                    {!link && (
                        <Button size="sm" variant="outline" disabled={!consent || pending || status.isPending || status.isError}
                            onClick={() => { setError(""); create.mutate({ ...input, allowSourceSharing: true }); }}>
                            {create.isPending ? "Creating…" : status.data?.active ? "Replace share link" : "Create share link"}
                        </Button>
                    )}
                </div>
                <p className="text-xs leading-relaxed">Revoking a link cannot recall copies already saved.</p>
            </PopoverContent>
        </Popover>
    );
}
