import { z } from "zod";
import { toast } from "sonner"
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import TextAreaAutosize from "react-textarea-autosize";
import { ArrowUpIcon, Loader2Icon, PencilLineIcon } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { useTRPC } from "@/trpc/client";
import { Button } from "@/components/ui/button";
import { Form, FormField } from "@/components/ui/form";
import { useState, useEffect, useRef } from "react";
import { submissionKey } from "@/lib/submission-key";
import { Usage } from "./usage";
import { useRouter } from "next/navigation";
interface Props {
    projectId: string;
    activeFragmentId?: string | null;
    quickActionPrompt?: string;
    onQuickActionUsed?: () => void;
}

const formSchema = z.object({
    value: z.string()
        .min(1, "Message is required")
        .max(10000, "Message is too long"),
});
export const MessageForm = ({ projectId, activeFragmentId, quickActionPrompt, onQuickActionUsed }: Props) => {
    const request = useRef<ReturnType<typeof submissionKey> | null>(null);

    const trpc = useTRPC();
    const router = useRouter();
    const queryClient = useQueryClient();

    const {data: usage} = useQuery(trpc.usage.status.queryOptions());

    const form = useForm<z.infer<typeof formSchema>>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            value: "",
        },
    });

    // Handle quick action prompt
    useEffect(() => {
        if (quickActionPrompt) {
            form.setValue("value", quickActionPrompt, {
                shouldValidate: true,
                shouldDirty: true,
                shouldTouch: true,
            });
            onQuickActionUsed?.();
        }
    }, [quickActionPrompt, form, onQuickActionUsed]);
    const createMessage = useMutation(trpc.messages.create.mutationOptions({
        onSuccess: () => {
            request.current = null;
            form.reset();
            queryClient.invalidateQueries(
                trpc.messages.getMany.queryOptions({ projectId })
            );
            queryClient.invalidateQueries(trpc.usage.status.queryOptions());
        },
        onError: (error) => {
            toast.error(error.message);
            if (error.data?.code === "TOO_MANY_REQUESTS") {
                router.push("/pricing");
            }
        }
    }))
    const onSubmit = async (values: z.infer<typeof formSchema>) => {
        request.current = submissionKey(request.current, JSON.stringify({
            value: values.value, projectId, fragmentId: activeFragmentId ?? null,
        }));
        await createMessage.mutateAsync({
            value: values.value,
            projectId,
            requestId: request.current.id,
            ...(activeFragmentId ? { fragmentId: activeFragmentId } : {}),
        });
    }
    const [isEnhancing, setIsEnhancing] = useState(false);
    const showUsage = !!usage;

    const enhancePrompt = useMutation(trpc.promptEnhancer.enhance.mutationOptions({
        onSuccess: (data) => {
            const enhancedPrompt = data.enhanced.trim();
            form.setValue("value", enhancedPrompt, {
                shouldDirty: true,
                shouldTouch: true,
                shouldValidate: true,
            });
            toast.success("Prompt updated in input");
            setIsEnhancing(false);
        },
        onError: () => {
            toast.error("Failed to enhance prompt");
            setIsEnhancing(false);
        }
    }));

    const handleEnhance = async () => {
        const currentValue = form.getValues("value");
        if (!currentValue.trim()) {
            toast.error("Please enter a prompt first");
            return;
        }
        setIsEnhancing(true);
        await enhancePrompt.mutateAsync({ prompt: currentValue });
    };

    const isPending = createMessage.isPending;
    const isButtonDisabled = isPending || !form.formState.isValid;
    return (
        <Form {...form}>
            <form
                onSubmit={form.handleSubmit(onSubmit)}
                className={cn(
                    "relative rounded-2xl border bg-background p-3 focus-within:border-ring",
                )}
            >
                {showUsage && <Usage points={usage.remainingPoints} msBeforeNext={usage.msBeforeNext} />}
                <FormField
                    control={form.control}
                    name="value"
                    render={({ field }) => (
                        <TextAreaAutosize
                            {...field}
                            disabled={isPending}
                            minRows={2}
                            maxRows={8}
                            className="workspace-scroll w-full resize-none border-none bg-transparent py-3 text-sm leading-6 outline-none placeholder:text-muted-foreground"
                            aria-label="Message Bloom"
                            aria-invalid={!!form.formState.errors.value}
                            placeholder="Ask Bloom to change something…"
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                                    e.preventDefault();
                                    form.handleSubmit(onSubmit)(e);
                                }
                            }}
                        />
                    )}
                />
                {form.formState.errors.value && <p role="alert" className="pb-2 text-sm text-destructive">{form.formState.errors.value.message}</p>}
                <div className="flex items-center justify-between gap-2">
                    <div className="text-xs text-muted-foreground">
                        <kbd className="mt-auto pointer-events-none inline-flex h-5 
                        select-none items-center gap-1 rounded bg-muted px-1.5 font-mono
                        text-xs font-medium text-muted-foreground
                         ">
                            <span>&#8984;</span>Enter
                        </kbd>
                        &nbsp;to send
                    </div>
                    <div className="flex gap-x-2">
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={handleEnhance}
                            disabled={isPending || isEnhancing || !form.getValues("value").trim()}
                            className="size-11 rounded-full md:size-8"
                            aria-label="Refine prompt"
                            title="Refine prompt"
                        >
                            {isEnhancing ? (
                                <Loader2Icon className="size-4 motion-safe:animate-spin" />
                            ) : (
                                <PencilLineIcon className="size-4" />
                            )}
                        </Button>
                        <Button
                            type="submit"
                            aria-label={isPending ? "Sending message" : "Send message"}
                            disabled={isButtonDisabled}
                            className={cn(
                                "size-11 rounded-full md:size-8",
                                isButtonDisabled && "bg-muted-foreground border"
                            )}>
                            {
                                isPending ?
                                    <Loader2Icon className="size-4 motion-safe:animate-spin" />
                                    :
                                    <ArrowUpIcon className="size-4" />
                            }
                        </Button>
                    </div>
                </div>
            </form>
        </Form>
    )
}
