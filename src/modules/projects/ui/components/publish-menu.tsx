import { useEffect, useId, useRef, useState } from "react";
import type { Fragment, PublishStatus } from "@prisma/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, ExternalLinkIcon, GlobeIcon, Loader2Icon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTRPC } from "@/trpc/client";

const labels: Record<PublishStatus, string> = {
    QUEUED: "Publishing queued", PREPARING: "Preparing website", REVIEW_REQUIRED: "Hosting review required",
    SUBMITTING: "Sending website to Vercel", BUILDING: "Building website", VERIFYING: "Verifying published website",
    READY: "Published", FAILED: "Publishing failed", UNKNOWN: "Hosting status needs reconciliation",
    UNPUBLISHING: "Taking website offline", UNPUBLISHED: "Not published",
};
const active = new Set<PublishStatus>(["QUEUED", "PREPARING", "SUBMITTING", "BUILDING", "VERIFYING", "UNKNOWN", "UNPUBLISHING"]);

export function PublishMenu({ projectId, fragment }: { projectId: string; fragment: Fragment | null }) {
    const trpc = useTRPC();
    const client = useQueryClient();
    const [open, setOpen] = useState(false);
    const [consent, setConsent] = useState(false);
    const [confirmOffline, setConfirmOffline] = useState(false);
    const [copied, setCopied] = useState(false);
    const [copyError, setCopyError] = useState("");
    const request = useRef<{ action: string; id: string } | null>(null);
    const titleId = useId();
    const consentId = useId();
    const offlineId = useId();
    const input = { projectId };
    const status = useQuery(trpc.publishing.status.queryOptions(input, {
        enabled: open,
        refetchInterval: query => {
            const state = query.state.data?.latest?.status;
            return open && state && active.has(state) && state !== "UNKNOWN" ? 3000 : false;
        },
    }));
    const data = status.data;
    const latest = data?.latest;
    const busy = Boolean(latest && active.has(latest.status));
    const invalidate = async () => { await client.invalidateQueries(trpc.publishing.status.queryOptions(input)); };
    const onSuccess = async () => {
        request.current = null;
        setConsent(false); setConfirmOffline(false); setCopied(false);
        await invalidate();
    };
    const publish = useMutation(trpc.publishing.publish.mutationOptions({ onSuccess }));
    const unpublish = useMutation(trpc.publishing.unpublish.mutationOptions({ onSuccess }));
    const pending = publish.isPending || unpublish.isPending;
    useEffect(() => {
        if (latest && !active.has(latest.status) && latest.requestId === request.current?.id) request.current = null;
    }, [latest]);
    const requestId = (action: string) => {
        if (request.current?.action !== action) request.current = { action, id: crypto.randomUUID() };
        return request.current!.id;
    };
    const unavailable = !data?.configured;
    const error = copyError || publish.error?.message || unpublish.error?.message || latest?.error;
    const label = status.isPending ? "Checking hosting…" : busy && latest ? labels[latest.status]
        : data?.liveUrl ? "Published" : latest?.status === "FAILED" ? labels.FAILED
            : latest?.status === "REVIEW_REQUIRED" ? labels.REVIEW_REQUIRED : "Not published";
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button size="sm" className="h-11 rounded-lg px-4 md:h-8" disabled={!fragment}>Publish</Button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={12} aria-labelledby={titleId}
                className="max-h-[calc(100dvh-5rem)] w-96 max-w-[calc(100vw-2rem)] space-y-4 overflow-y-auto rounded-xl p-4 data-[state=open]:animate-none data-[state=closed]:animate-none">
                <div className="flex items-center justify-between gap-3">
                    <h2 id={titleId} className="text-base font-semibold">Publish website</h2>
                    <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label="Close publishing" onClick={() => setOpen(false)}>
                        <XIcon className="size-4" />
                    </Button>
                </div>
                <div className="flex items-center gap-3 rounded-lg border p-3">
                    {busy && latest?.status !== "UNKNOWN" ? <Loader2Icon className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                        : <GlobeIcon className="size-4 shrink-0" aria-hidden="true" />}
                    <div className="min-w-0">
                        <p role="status" className="text-sm font-medium">{label}</p>
                        <p className="mt-1 truncate text-xs" title={fragment?.title}>Selected version: {fragment?.title}</p>
                    </div>
                </div>
                {data?.liveUrl && (
                    <div className="space-y-2">
                        <p className="text-sm font-medium">Website address</p>
                        <div className="flex min-w-0 items-center gap-2 rounded-lg border pl-3">
                            <a href={data.liveUrl} target="_blank" rel="noopener noreferrer" aria-label="Open published website"
                                className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                                <span className="truncate">{data.liveUrl.replace("https://", "")}</span><ExternalLinkIcon className="size-4 shrink-0" />
                            </a>
                            <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label={copied ? "Website address copied" : "Copy website address"}
                                onClick={async () => {
                                    try { await navigator.clipboard.writeText(data.liveUrl!); setCopied(true); setCopyError(""); }
                                    catch { setCopyError("Select and copy the website address manually."); }
                                }}><CopyIcon className="size-4" /></Button>
                        </div>
                        {data.liveFragmentId !== fragment?.id && <p className="text-xs leading-relaxed">An earlier version is live. Publish an update to use the selected version.</p>}
                    </div>
                )}
                {unavailable && !status.isPending && !status.isError && (
                    <div className="space-y-2 text-sm leading-relaxed">
                        <p className="font-medium">Vercel connection required</p>
                        <p>Bloom&apos;s website hosting is not configured yet. Preview and source-sharing links are not published websites.</p>
                    </div>
                )}
                {status.isError && <p role="alert" className="text-sm">Hosting status could not be loaded. Check again before publishing.</p>}
                {error && <p role="alert" className="text-sm leading-relaxed">{error}</p>}
                {!unavailable && !busy && fragment && (
                    <label htmlFor={consentId} className="flex min-h-11 items-start gap-3 text-sm leading-relaxed">
                        <input id={consentId} type="checkbox" className="mt-1 size-4 shrink-0 accent-primary" checked={consent}
                            disabled={pending} onChange={event => setConsent(event.target.checked)} />
                        This website and any data embedded in it will be public. I have checked it for secrets.
                    </label>
                )}
                {fragment && !fragment.snapshotComplete && !unavailable && <p className="text-sm">This is an incomplete source snapshot. Generate a new version before publishing.</p>}
                <div className="flex items-center justify-between gap-3 border-t pt-4">
                    <Button size="sm" variant="ghost" className="h-11 md:h-8" disabled={status.isFetching || pending}
                        onClick={() => void status.refetch()}>Check status</Button>
                    <Button size="sm" className="h-11 md:h-8"
                        disabled={unavailable || status.isError || status.isPending || busy || pending || !consent || !fragment?.snapshotComplete}
                        onClick={() => {
                            if (!fragment) return;
                            publish.mutate({ projectId, fragmentId: fragment.id, requestId: requestId(`publish-${fragment.id}`), allowPublicAccess: true });
                        }}>
                        {unavailable ? "Hosting setup required" : busy || pending ? "Publishing…" : data?.liveUrl ? "Publish update" : "Publish website"}
                    </Button>
                </div>
                {data?.hasHostingProject && !busy && (
                    <div className="space-y-3 border-t pt-4">
                        <label htmlFor={offlineId} className="flex min-h-11 items-start gap-3 text-sm leading-relaxed">
                            <input id={offlineId} type="checkbox" className="mt-1 size-4 shrink-0 accent-primary" checked={confirmOffline}
                                disabled={pending} onChange={event => setConfirmOffline(event.target.checked)} />
                            Take this website offline and remove all its hosted versions. Keep my Bloom project and source.
                        </label>
                        <Button variant="outline" size="sm" className="h-11 w-full md:h-8" disabled={!confirmOffline || pending || unavailable || status.isError}
                            onClick={() => unpublish.mutate({ projectId, requestId: requestId("unpublish"), confirmUnpublish: true })}>
                            Unpublish
                        </Button>
                    </div>
                )}
                <p className="text-xs leading-relaxed">Hosted on Vercel, independently of your preview. Your conversation is not included.</p>
            </PopoverContent>
        </Popover>
    );
}
