import { format } from "date-fns"
import { Fragment, MessageRole, MessageType } from "@prisma/client";
import { cn } from "@/lib/utils";
import Image from "next/image";
import { ChevronRightIcon, Code2Icon, PencilLineIcon, BugIcon, PlusCircleIcon, SmartphoneIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

interface UserMessageProps {
    content: string;
}
const UserMessage = ({ content }: UserMessageProps) => {
    return (
        <div className="flex justify-end pb-6 pl-8">
            <div className="max-w-full rounded-2xl bg-muted px-4 py-3 text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {content}
            </div>

        </div>
    )
}

interface FragmentCardProps {
    fragments: Fragment;
    isActiveFragment: boolean;
    onFragmentClick: (fragment: Fragment) => void;
}
const FragmentCard = ({ fragments, isActiveFragment, onFragmentClick }: FragmentCardProps) => {
    return (
        <button className={cn(
            "flex w-full min-w-0 items-center gap-3 rounded-xl border bg-background p-3 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
            isActiveFragment &&
            "border-primary/60 bg-primary/5"
        )}
            aria-pressed={isActiveFragment}
            onClick={() => onFragmentClick(fragments)}>
            <Code2Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm font-medium" title={fragments.title}>{fragments.title}</span>
                <span className="text-xs text-muted-foreground">{isActiveFragment ? "Selected version" : "View version"}</span>
            </div>
            <div className="flex items-center justify-center mt-0.5">
                <ChevronRightIcon className="size-4"/>
            </div>
        </button>
    )
}
interface QuickActionsProps {
    fragmentTitle: string;
    onAction: (prompt: string) => void;
}

const QuickActions = ({ fragmentTitle, onAction }: QuickActionsProps) => {
    const actions = [
        {
            icon: PencilLineIcon,
            label: "Improve design",
            prompt: `Improve the visual design and UI of "${fragmentTitle}". Make it more modern, polished, and visually appealing with better colors, spacing, and typography.`
        },
        {
            icon: BugIcon,
            label: "Fix issues",
            prompt: `Review and fix any bugs, errors, or issues in "${fragmentTitle}". Also improve error handling and edge cases.`
        },
        {
            icon: PlusCircleIcon,
            label: "Add feature",
            prompt: `Add a useful new feature to "${fragmentTitle}". Choose something that would enhance the functionality and user experience.`
        },
        {
            icon: SmartphoneIcon,
            label: "Make responsive",
            prompt: `Improve the mobile responsiveness of "${fragmentTitle}". Make sure it looks great and works perfectly on all screen sizes.`
        }
    ];

    return (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Suggested edits">
            {actions.map((action) => (
                <Button
                    key={action.label}
                    variant="ghost"
                    size="sm"
                    onClick={() => onAction(action.prompt)}
                    className="h-11 gap-2 rounded-lg px-2 text-xs text-muted-foreground md:h-8"
                >
                    <action.icon className="size-4" />
                    {action.label}
                </Button>
            ))}
        </div>
    );
};

interface AssistantMessageProps {
    content: string;
    fragments: Fragment | null;
    createdAt: Date;
    isActiveFragment: boolean;
    onFragmentClick: (fragment: Fragment) => void;
    type: MessageType;
    onQuickAction?: (prompt: string) => void;
}
const AssistantMessage = ({ content, fragments, createdAt, isActiveFragment, onFragmentClick, type, onQuickAction }: AssistantMessageProps) => {
    return (
        <div className={cn(
            "group flex min-w-0 flex-col gap-3 pb-6",
            type === "ERROR" && "text-destructive",
        )}>
            <div className="flex min-w-0 items-center gap-2">
                <Image src="/logo.svg" alt="" width={16} height={16} className="shrink-0" />
                <span className="text-sm font-medium">Bloom</span>
                <time dateTime={createdAt.toISOString()} className="ml-auto shrink-0 text-xs text-muted-foreground" title={format(createdAt, "MMM dd, yyyy")}>
                    {format(createdAt, "HH:mm")}
                </time>

            </div>
            <div className="flex min-w-0 flex-col gap-3">
                <p className="text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{content}</p>
                {
                    fragments && type === "RESULT" && (
                        <>
                            <FragmentCard
                                fragments={fragments}
                                isActiveFragment={isActiveFragment}
                                onFragmentClick={onFragmentClick}
                            />
                             {onQuickAction && isActiveFragment && (
                                <QuickActions
                                    fragmentTitle={fragments.title}
                                    onAction={onQuickAction}
                                />
                            )}
                        </>
                    )
                }
            </div>
        </div>
    )
}
interface MessageCardProps {
    content: string;
    role: MessageRole;
    fragments: Fragment | null;
    createdAt: Date;
    isActiveFragment: boolean;
    onFragmentClick: (fragment: Fragment) => void;
    type: MessageType;
    onQuickAction?: (prompt: string) => void;
}

export const MessageCard = ({ content, role, fragments, createdAt, isActiveFragment, onFragmentClick, type, onQuickAction }: MessageCardProps) => {
    if (role === "ASSISTANT") {
        return (
            <AssistantMessage
                content={content}
                fragments={fragments}
                createdAt={createdAt}
                isActiveFragment={isActiveFragment}
                onFragmentClick={onFragmentClick}
                type={type}
                onQuickAction={onQuickAction}
            />
        )
    }

    return (
        <UserMessage content={content} />
    )
}
