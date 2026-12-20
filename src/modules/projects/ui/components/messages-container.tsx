import { useEffect, useRef, useState } from "react";

import { useSuspenseQuery } from "@tanstack/react-query";
import { useTRPC } from "@/trpc/client";
import { MessageCard } from "./message-card";
import { MessageForm } from "./message-form";
import { Fragment } from "@prisma/client";
import { MessageLoading } from "./message-loading";
import { RetryGeneration } from "./retry-generation";
import { hasActiveGeneration, MESSAGE_POLL_INTERVAL_MS } from "../polling";

interface Props {
    projectId: string;
    activeFragment: Fragment | null;
    setActiveFragment: (fragment: Fragment | null) => void;
}
export const MessagesContainer = ({ projectId, activeFragment, setActiveFragment }: Props) => {
    const trpc = useTRPC();

    const scrollRef = useRef<HTMLDivElement>(null);
    const followLatest = useRef(true);
    const lastAssistantMessageIdRef = useRef<string | null>(null);
    const [quickActionPrompt, setQuickActionPrompt] = useState<string>("");
    const { data: messages } = useSuspenseQuery(trpc.messages.getMany.queryOptions({
        projectId: projectId,
    },{
        // Poll quickly only while a run is active. Once it settles, stop until the
        // next submission or window focus, so an idle tab costs no function calls.
        refetchInterval: query => hasActiveGeneration(query.state.data) ? MESSAGE_POLL_INTERVAL_MS : false,
        refetchIntervalInBackground: false,
        refetchOnWindowFocus: "always",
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
        const scroller = scrollRef.current;
        if (scroller && (followLatest.current || messages[messages.length - 1]?.role === "USER")) {
            scroller.scrollTop = scroller.scrollHeight;
        }
    }, [messages, activeFragment?.id]);

    const lastMessage = messages[messages.length - 1];
    const isLastMessageUser = lastMessage?.role === "USER";

    const handleQuickAction = (prompt: string) => {
        setQuickActionPrompt(prompt);
    };
    
    return (
        <div className="flex flex-col flex-1 min-h-0">
            <div ref={scrollRef} className="workspace-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain"
                onScroll={event => {
                    const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
                    followLatest.current = scrollHeight - scrollTop - clientHeight < 96;
                }}>
                <div className="min-w-0 px-4 pt-4">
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
                </div>
            </div>
            <div className="shrink-0 px-3 pb-3 pt-2">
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
