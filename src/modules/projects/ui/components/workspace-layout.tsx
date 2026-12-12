"use client";

import { useEffect, useState, type ReactNode } from "react";
import { CodeIcon, EyeIcon, MessageSquareIcon } from "lucide-react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type CanvasView = "preview" | "code";
type MobileView = "chat" | CanvasView;

interface WorkspaceLayoutProps {
    projectMenu: ReactNode;
    actions: ReactNode;
    chat: ReactNode;
    preview: ReactNode;
    code: ReactNode;
}

/** Single workspace tree: panels never alter the toolbar or canvas geometry. */
export function WorkspaceLayout({ projectMenu, actions, chat, preview, code }: WorkspaceLayoutProps) {
    const [canvasView, setCanvasView] = useState<CanvasView>("preview");
    const [mobileView, setMobileView] = useState<MobileView>("chat");
    const [desktop, setDesktop] = useState<boolean | null>(null);
    useEffect(() => {
        const media = window.matchMedia("(min-width: 768px)");
        const update = () => setDesktop(media.matches);
        update();
        media.addEventListener("change", update);
        return () => media.removeEventListener("change", update);
    }, []);
    const view = desktop ? canvasView : mobileView;
    const chooseView = (next: CanvasView) => {
        setCanvasView(next);
        setMobileView(next);
    };
    return (
        <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-sidebar" data-testid="project-workspace">
            <header className="flex h-14 shrink-0 items-center gap-2 px-3" aria-label="Project toolbar">
                <div className="flex min-w-0 flex-1 items-center md:w-[35%] md:flex-none md:pr-4">{projectMenu}</div>
                <div className="flex min-w-0 items-center gap-2 md:flex-1">
                    <div className="hidden items-center gap-1 rounded-lg border bg-background/50 p-1 md:flex" role="group" aria-label="Canvas view">
                        <Button size="sm" variant={canvasView === "preview" ? "secondary" : "ghost"} className="h-7 gap-2 shadow-none"
                            aria-pressed={canvasView === "preview"} onClick={() => chooseView("preview")}><EyeIcon className="size-4" />Preview</Button>
                        <Button size="sm" variant={canvasView === "code" ? "secondary" : "ghost"} className="h-7 gap-2 shadow-none"
                            aria-pressed={canvasView === "code"} onClick={() => chooseView("code")}><CodeIcon className="size-4" />Code</Button>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>
                </div>
            </header>
            <div className="min-h-0 flex-1" data-testid="workspace-panels">
                <ResizablePanelGroup direction="horizontal" className="h-full">
                    <ResizablePanel defaultSize={35} minSize={25} maxSize={55}
                        className={cn("flex min-h-0 flex-col", view === "chat" ? "" : "hidden md:flex")}>
                        <section className="flex min-h-0 flex-1 flex-col overflow-hidden" aria-label="Project conversation">
                            {chat}
                        </section>
                    </ResizablePanel>
                    <ResizableHandle className="hidden w-1 bg-transparent md:flex" />
                    <ResizablePanel defaultSize={65} minSize={45}
                        className={cn("min-h-0 pb-3 pr-3 pl-3 md:pl-0", view === "chat" ? "hidden md:block" : "")}>
                        <main className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-background"
                            aria-label={view === "code" ? "Code workspace" : "Website preview workspace"}
                            data-testid="workspace-canvas">
                            {desktop === null ? null : view === "code" ? code : view === "preview" ? preview : null}
                        </main>
                    </ResizablePanel>
                </ResizablePanelGroup>
            </div>
            <nav className="flex h-14 shrink-0 items-center justify-center gap-1 border-t px-3 md:hidden" aria-label="Workspace view">
                {([
                    { id: "chat", label: "Chat", Icon: MessageSquareIcon },
                    { id: "preview", label: "Preview", Icon: EyeIcon },
                    { id: "code", label: "Code", Icon: CodeIcon },
                ] as const).map(({ id, label, Icon }) => (
                    <Button key={id} size="sm" variant={mobileView === id ? "secondary" : "ghost"}
                        className="h-11 flex-1 gap-2" aria-pressed={mobileView === id}
                        onClick={() => {
                            setMobileView(id);
                            if (id !== "chat") setCanvasView(id);
                        }}><Icon className="size-4" />{label}</Button>
                ))}
            </nav>
        </div>
    );
}
