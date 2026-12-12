import { useState } from "react";
import { DownloadIcon, Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";

export function DownloadSource({ fragmentId }: { fragmentId: string }) {
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const download = async () => {
        setPending(true);
        setError("");
        try {
            const response = await fetch(`/api/fragments/${encodeURIComponent(fragmentId)}/export`);
            if (!response.ok) throw new Error("Download failed. Please try again.");
            const url = URL.createObjectURL(await response.blob());
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = "bloom-source.zip";
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Download failed.");
        } finally { setPending(false); }
    };
    return (
        <div className="flex items-center gap-2">
            {error && <span role="alert" className="max-w-48 text-xs">{error}</span>}
            <Button variant="ghost" size="sm" className="h-11 gap-2 md:h-8" onClick={download} disabled={pending}>
                {pending ? <Loader2Icon className="size-4 motion-safe:animate-spin" /> : <DownloadIcon className="size-4" />}
                <span>{pending ? "Downloading…" : "Download code"}</span>
            </Button>
        </div>
    );
}
