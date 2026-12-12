import { useEffect, useState } from "react";
import { Fragment } from "@prisma/client";
import {
    AlertCircleIcon,
    ExternalLinkIcon,
    Loader2Icon,
    MonitorIcon,
    RefreshCcwIcon,
    SmartphoneIcon,
    TabletIcon,
} from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/hint";
import { useTRPC } from "@/trpc/client";
import { cn } from "@/lib/utils";

interface Props {
    data: Pick<Fragment,"id"|"sandboxUrl">;
    projectId?: string;
}

type Viewport = "desktop" | "tablet" | "mobile";

type WakeState = "ready" | "waking" | "unavailable" | "expired";

const VIEWPORTS: { id: Viewport; label: string; icon: typeof MonitorIcon; width: number | null }[] = [
    { id: "desktop", label: "Desktop", icon: MonitorIcon, width: null },
    { id: "tablet", label: "Tablet", icon: TabletIcon, width: 768 },
    { id: "mobile", label: "Mobile", icon: SmartphoneIcon, width: 390 },
];

export const FragmentWeb = ({ data, projectId }: Props) => {
    const trpc = useTRPC();
    const [copied, setCopied] = useState(false);
    const [fragmentKey, setFragmentKey] = useState(0);
    const [viewport, setViewport] = useState<Viewport>("desktop");
    const [previewUrl, setPreviewUrl] = useState<string | null>(data.sandboxUrl);
    const [wakeState, setWakeState] = useState<WakeState>("waking");
    const [attempt, setAttempt] = useState(0);
    const [resolvedFragmentId, setResolvedFragmentId] = useState<string | null>(null);
    const [expiresAt, setExpiresAt] = useState<number | null>(null);
    const stablePath=projectId ? `/preview/${encodeURIComponent(projectId)}` : null;
    const linkUrl=stablePath ? `${typeof window !== "undefined" ? window.location.origin : ""}${stablePath}` : previewUrl;

    const ensurePreview = useMutation(
        trpc.fragments.ensurePreview.mutationOptions()
    );

    const { mutateAsync } = ensurePreview;
    useEffect(() => {
        let cancelled = false;
        setWakeState("waking");
        setCopied(false);
        void mutateAsync({ fragmentId: data.id }).then(
            (state) => {
                if (cancelled) return;
                setResolvedFragmentId(data.id);
                if (state.status !== "running" || !state.sandboxUrl) {
                    setWakeState("unavailable");
                    return;
                }

                setPreviewUrl(state.sandboxUrl);
                setExpiresAt(state.sandboxExpiresAt ? new Date(state.sandboxExpiresAt).getTime() : null);
                setWakeState("ready");
                setFragmentKey((prev) => prev + 1);
            },
            () => {
                if (cancelled) return;
                setResolvedFragmentId(data.id);
                setWakeState("unavailable");
            }
        );
        return () => { cancelled = true; };
    }, [data.id, attempt, mutateAsync]);

    useEffect(() => {
        if (wakeState !== "ready" || expiresAt === null) return;
        const expire = () => {
            if (Date.now() >= expiresAt) setWakeState("expired");
        };
        const timeout = window.setTimeout(expire, Math.max(0, expiresAt - Date.now()));
        // Background-tab timers can be throttled; check again on return.
        document.addEventListener("visibilitychange", expire);
        window.addEventListener("focus", expire);
        return () => {
            window.clearTimeout(timeout);
            document.removeEventListener("visibilitychange", expire);
            window.removeEventListener("focus", expire);
        };
    }, [wakeState, expiresAt]);

    const onRefresh = () => {
        setAttempt((prev) => prev + 1);
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(linkUrl ?? "");
            setCopied(true);
            setTimeout(() => { setCopied(false); }, 2000);
        } catch { setCopied(false); }
    };

    const activeViewport = VIEWPORTS.find((v) => v.id === viewport) ?? VIEWPORTS[0];
    const isWaking = wakeState === "waking" || resolvedFragmentId !== data.id;
    const isUnavailable = !isWaking && (wakeState === "unavailable" || wakeState === "expired");

    return (
        <div className="flex flex-col w-full h-full">
            <div className="p-2 border-b bg-sidebar flex flex-wrap items-center gap-2">
                <Hint text="Refresh" side="bottom" align="start">
                    <Button
                        size="sm"
                        variant="outline"
                        aria-label="Refresh preview"
                        className="min-h-11 min-w-11 md:min-h-8 md:min-w-0"
                        onClick={onRefresh}
                        disabled={isWaking || isUnavailable}
                    >
                        <RefreshCcwIcon />
                    </Button>
                </Hint>
                <Button
                    size="sm"
                    variant="outline"
                    onClick={handleCopy}
                    title={stablePath ? "Copy the project’s latest preview link. Older versions remain selectable in the editor." : "Copy preview link"}
                    disabled={!previewUrl || copied || isWaking || isUnavailable}
                    className="flex-1 min-h-11 md:min-h-8 min-w-24 justify-start text-start font-normal"
                >
                    <span className="truncate">
                        {copied ? "Copied!" : (linkUrl ?? "Preview unavailable")}
                    </span>
                </Button>
                <div className="flex items-center gap-x-0.5 border rounded-md p-0.5">
                    {VIEWPORTS.map((v) => (
                        <Hint key={v.id} text={v.label} side="bottom">
                            <Button
                                type="button"
                                size="icon"
                                variant={viewport === v.id ? "default" : "ghost"}
                                className="size-11 md:size-7"
                                aria-pressed={viewport === v.id}
                                onClick={() => setViewport(v.id)}
                            >
                                <v.icon className="size-4" />
                                <span className="sr-only">{v.label}</span>
                            </Button>
                        </Hint>
                    ))}
                </div>
                <Hint text={stablePath ? "Open latest preview in new tab" : "Open in new tab"} side="bottom" align="start">
                    <Button
                        size="sm"
                        disabled={!previewUrl || isWaking || isUnavailable}
                        variant="outline"
                        aria-label="Open preview in new tab"
                        className="min-h-11 min-w-11 md:min-h-8 md:min-w-0"
                        onClick={() => {
                            if (!previewUrl) return;
                            window.open(linkUrl ?? previewUrl, "_blank", "noopener,noreferrer");
                        }}
                    >
                        <ExternalLinkIcon />
                    </Button>
                </Hint>
            </div>
            <div className="flex-1 min-h-0 overflow-auto bg-muted/30 dark:bg-black/20 flex justify-center">
                <div
                    className={cn(
                        "h-full w-full bg-background motion-safe:transition-[width] duration-200",
                        activeViewport.width && "border-x shadow-sm"
                    )}
                    style={activeViewport.width ? { width: activeViewport.width, maxWidth: "100%" } : undefined}
                >
                    {isWaking && (
                        <div role="status" className="flex h-full w-full flex-col items-center justify-center gap-3 text-foreground">
                            <Loader2Icon aria-hidden="true" className="size-6 motion-safe:animate-spin" />
                            <p className="text-sm">Waking up your preview…</p>
                        </div>
                    )}
                    {isUnavailable && (
                        <div role="alert" className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center text-foreground">
                            <AlertCircleIcon className="size-6" />
                            <div className="max-w-md space-y-1">
                                <p className="text-sm font-medium text-foreground">
                                    {wakeState === "expired" ? "Preview session expired" : "Preview could not be opened"}
                                </p>
                                <p className="text-sm">
                                    Try again to resume or rebuild this version. Its saved code is still available in the Code tab.
                                </p>
                            </div>
                            <Button size="sm" variant="outline" className="min-h-11 md:min-h-8" onClick={onRefresh}>
                                Try again
                            </Button>
                        </div>
                    )}
                    {!isWaking && !isUnavailable && (
                        <iframe
                            title="Website preview"
                            key={fragmentKey}
                            className="h-full w-full"
                            sandbox="allow-forms allow-scripts allow-same-origin"
                            loading="lazy"
                            onError={() => setWakeState("unavailable")}
                            src={previewUrl ?? ""}
                        ></iframe>
                    )}
                </div>
            </div>
        </div>
    )
}
