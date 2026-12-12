"use client"
import { z } from "zod";
import { toast } from "sonner"
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import TextAreaAutosize from "react-textarea-autosize";
import { ArrowUpIcon, Loader2Icon, SlidersHorizontalIcon } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { useTRPC } from "@/trpc/client";
import { Button } from "@/components/ui/button";
import { Form, FormField } from "@/components/ui/form";
import { useRef, useState } from "react";
import { submissionKey } from "@/lib/submission-key";
import { PROJECT_TEMPLATES } from "../../constants";
import { useClerk } from "@clerk/nextjs";


const formSchema = z.object({
    value: z.string()
        .min(1, "Message is required")
        .max(10000, "Message is too long"),
});
export const ProjectForm = () => {
    const request = useRef<ReturnType<typeof submissionKey> | null>(null);
    const router = useRouter();
    const trpc = useTRPC();
    const clerk = useClerk();
    const queryClient = useQueryClient();
    const form = useForm<z.infer<typeof formSchema>>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            value: "",
        },
    });
    const createProject = useMutation(trpc.projects.create.mutationOptions({
        onSuccess: (data) => {
            request.current = null;
            queryClient.invalidateQueries({ queryKey: trpc.projects.getMany.pathKey() });
            queryClient.invalidateQueries(trpc.usage.status.queryOptions());
            router.push(`/projects/${data.id}`);
        },
        onError: (error) => {
            if (error.data?.code === "UNAUTHORIZED") {
                clerk.openSignIn();
                return;
            }
            if (error.data?.code === "TOO_MANY_REQUESTS") {
                router.push("/pricing");
                return;
            }
            toast.error(error.message);
        }
    }))
    const onSubmit = (values: z.infer<typeof formSchema>) => {
        request.current = submissionKey(request.current, values.value);
        createProject.mutate({
            value: values.value,
            requestId: request.current.id,
        });
    }
    const onSelect = (value: string)=>{
        form.setValue("value", value , {
             shouldDirty: true,
             shouldTouch: true,
             shouldValidate: true,
        });
    }
    const [isFocused, setIsFocused] = useState(false);
    const [isEnhancing, setIsEnhancing] = useState(false);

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
        onError: (error) => {
            if (error.data?.code === "UNAUTHORIZED") {
                clerk.openSignIn();
            } else {
                toast.error("Failed to enhance prompt");
            }
            setIsEnhancing(false);
        }
    }));

    const handleEnhance = () => {
        const currentValue = form.getValues("value");
        if (!currentValue.trim()) {
            toast.error("Please enter a prompt first");
            return;
        }
        setIsEnhancing(true);
        enhancePrompt.mutate({ prompt: currentValue });
    };

    const isPending = createProject.isPending;
    const isButtonDisabled = isPending || isEnhancing || !form.formState.isValid;
    return (
        <Form {...form}>
            <section className="space-y-6">
                <form
                    onSubmit={form.handleSubmit(onSubmit)}
                    className={cn(
                        "relative rounded-xl border bg-background p-4",
                        isFocused && "border-foreground ring-1 ring-foreground",
                    )}
                >
                    <FormField
                        control={form.control}
                        name="value"
                        render={({ field }) => (
                            <TextAreaAutosize
                                {...field}
                                disabled={isPending}
                                onFocus={() => setIsFocused(true)}
                                onBlur={() => { field.onBlur(); setIsFocused(false); }}
                                minRows={3}
                                maxRows={8}
                                className="w-full resize-none border-none bg-transparent text-base outline-none placeholder:text-foreground/80"
                                aria-label="Describe your website"
                                placeholder="A portfolio for my photography, with a gallery and a contact page…"
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !isButtonDisabled) {
                                        e.preventDefault();
                                        form.handleSubmit(onSubmit)(e);
                                    }
                                }}
                            />
                        )}
                    />
                    <div className="flex items-end justify-between gap-x-2 pt-2">
                        <p className="text-xs text-foreground">Ctrl / ⌘ + Enter to send</p>
                        <div className="flex gap-x-2">
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={handleEnhance}
                                disabled={isPending || isEnhancing || !form.getValues("value").trim()}
                                className="size-11 rounded-lg"
                                aria-label="Improve prompt"
                                title="Enhance prompt with AI"
                            >
                                {isEnhancing ? (
                                    <Loader2Icon className="size-4 motion-safe:animate-spin" />
                                ) : (
                                    <SlidersHorizontalIcon className="size-4" />
                                )}
                            </Button>
                            <Button
                                disabled={isButtonDisabled}
                                className="size-11 rounded-lg"
                                aria-label={isPending ? "Creating project" : "Create project"}>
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
                <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:justify-center" aria-label="Starting ideas">
                    {PROJECT_TEMPLATES.map((template) => (
                        <Button key={template.title} type="button" variant="outline" size="sm" className="h-11 whitespace-normal rounded-lg bg-transparent px-3 text-center font-normal md:h-8 md:whitespace-nowrap" disabled={isPending || isEnhancing} onClick={() => onSelect(template.prompt)}>
                            {template.title}
                        </Button>
                    ))}
                </div>
            </section>
        </Form>
    )
}
