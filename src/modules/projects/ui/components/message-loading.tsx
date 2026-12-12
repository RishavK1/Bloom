import Image from "next/image";
import { Loader2Icon } from "lucide-react";

/** No fabricated progress stages while the generation is still running. */
export const MessageLoading = () => (
    <div role="status" className="flex flex-col gap-3 pb-6">
        <div className="flex items-center gap-2">
            <Image src="/logo.svg" alt="" width={16} height={16} />
            <span className="text-sm font-medium">Bloom</span>
        </div>
        <p className="flex items-center gap-2 text-sm leading-6 text-muted-foreground">
            <Loader2Icon aria-hidden="true" className="size-4 motion-safe:animate-spin" />
            Working on your request…
        </p>
    </div>
);
