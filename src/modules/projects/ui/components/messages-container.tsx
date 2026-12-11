import { useEffect, useRef, useState } from "react";

import { useSuspenseQuery } from "@tanstack/react-query";
import { useTRPC } from "@/trpc/client";
import { MessageCard } from "./message-card";
import { MessageForm } from "./message-form";
import { Fragment } from "@prisma/client";
import { MessageLoading } from "./message-loading";
import { RetryGeneration } from "./retry-generation";

interface Props {
    projectId: string;
    activeFragment: Fragment | null;
    setActiveFragment: (fragment: Fragment | null) => void;
}
export const MessagesContainer = ({ projectId, activeFragment, setActiveFragment }: Props) => {
    const trpc = useTRPC();

    const bottonRef = useRef<HTMLDivElement>(null);
    const lastAssistantMessageIdRef = useRef<string | null>(null);
    const [quickActionPrompt, setQuickActionPrompt] = useState<string>("");
    const { data: messages } = useSuspenseQuery(trpc.messages.getMany.queryOptions({
        projectId: projectId,
    },{
        refetchInterval: 5000, // 5 seconds todo
    }));
    useEffect(() => {
        const lastAssistantMessage = messages.findLast(
            (message) => message.role === "ASSISTANT"
        );

        if(
            lastAssistantMessage?.fragments &&
            lastAssistantMessage.id !== lastAssistantMessageIdRef.current
        ){
            setActiveFragment(lastAssistantMessage.fragments);
            lastAssistantMessageIdRef.current = lastAssistantMessage.id;
        }
    }, [messages, setActiveFragment]);

    useEffect(() => {
        bottonRef.current?.scrollIntoView();
    }, [messages.length]);

    const lastMessage = messages[messages.length - 1];
    const isLastMessageUser = lastMessage?.role === "USER";

    const handleQuickAction = (prompt: string) => {
        setQuickActionPrompt(prompt);
    };
    
    return (
        <div className="flex flex-col flex-1 min-h-0">
            <div className=" flex-1 min-h-0 overflow-y-auto">
                <div className="pt-2 pr-1">
                    {
                        messages.map((message) => (
                            <div key={message.id}>
                            <MessageCard
                                key={message.id}
                                content={message.content}
                                role={message.role}
                                fragments={message.fragments}
                                createdAt={message.createdAt}
                                isActiveFragment={activeFragment?.id === message.fragments?.id}
                                onFragmentClick={() => { setActiveFragment(message.fragments) }}
                                type={message.type}
                                onQuickAction={handleQuickAction}
                            />
                            {message.run?.status === "FAILED" && (
                                <div className="px-4 pb-4">
                                    <RetryGeneration key={message.run.id} run={message.run} projectId={projectId} />
                                </div>
                            )}
                            </div>
                        ))
                    }
                    {isLastMessageUser && <MessageLoading/>}
                    <div ref={bottonRef} />
                </div>
            </div>
            <div className="relative p-2 pt-1">
                <div className="absolute -top-6 left-0 right-0 h-6 bg-gradient-to-b from-transparent
                to-background/70 pointer-events-none" />
                <MessageForm
                    projectId={projectId}
                    activeFragmentId={activeFragment?.id ?? null}
                    quickActionPrompt={quickActionPrompt}
                    onQuickActionUsed={() => setQuickActionPrompt("")}
                />
            </div>
        </div>
    )
}
