import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { generationCost } from "@/lib/generation-policy";
import { useTRPC } from "@/trpc/client";

export interface RetryableRun {
    id: string;
    status: string;
    retryIndex: number;
    prompt: string;
}

export function RetryGeneration({ run, projectId }: { run: RetryableRun; projectId: string }) {
    const trpc = useTRPC();
    const client = useQueryClient();
    const requestId = useRef<string | null>(null);
    const [confirmed, setConfirmed] = useState(false);
    const retry = useMutation(trpc.messages.create.mutationOptions({
        onSuccess: () => {
            setConfirmed(true);
            void client.invalidateQueries(trpc.messages.getMany.queryOptions({ projectId }));
            void client.invalidateQueries(trpc.usage.status.queryOptions());
        },
    }));
    if (run.status !== "FAILED") return null;
    const cost = generationCost(run.retryIndex + 1);
    return (
        <div className="flex flex-col items-start gap-2">
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 md:min-h-8"
                disabled={retry.isPending || confirmed}
                onClick={() => {
                    requestId.current ??= crypto.randomUUID();
                    retry.mutate({
                        projectId, value: run.prompt, retryOfRunId: run.id,
                        requestId: requestId.current,
                    });
                }}
            >
                {confirmed ? "Retry queued" : retry.isPending ? "Queuing retry…" : cost ? "Retry (1 credit)" : "Retry free"}
            </Button>
            {retry.error && <p role="alert" className="text-sm">{retry.error.message}</p>}
        </div>
    );
}
