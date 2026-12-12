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

/** Each pane owns its header, so resizing never detaches the canvas controls. */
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
        <div className="project-workspace flex h-dvh min-h-0 flex-col overflow-hidden bg-sidebar" data-testid="project-workspace">
            {!desktop && <header className="flex h-14 shrink-0 items-center gap-2 px-3" aria-label="Project toolbar">
                <div className="flex min-w-0 flex-1 items-center">{projectMenu}</div>
                <div className="flex shrink-0 items-center gap-1">{actions}</div>
            </header>}
            <div className="min-h-0 flex-1" data-testid="workspace-panels">
                <ResizablePanelGroup direction="horizontal" className="h-full">
                    <ResizablePanel id="conversation" order={1} defaultSize={35} minSize={25} maxSize={55}
                        className={cn("flex min-h-0 min-w-0 flex-col", view === "chat" ? "" : "hidden md:flex")}>
                        {desktop && <header className="flex h-14 shrink-0 items-center gap-2 px-4" aria-label="Project toolbar">
                            {projectMenu}
                        </header>}
                        <section className="flex min-h-0 flex-1 flex-col overflow-hidden" aria-label="Project conversation">
                            {chat}
                        </section>
                    </ResizablePanel>
                    <ResizableHandle aria-label="Resize conversation and canvas" className="hidden w-2 bg-transparent hover:bg-border/40 md:flex" />
                    <ResizablePanel id="canvas" order={2} defaultSize={65} minSize={45}
                        className={cn("flex min-h-0 min-w-0 flex-col px-3 pb-3 md:pl-0", view === "chat" ? "hidden md:flex" : "")}>
                        {desktop && <header className="flex h-14 shrink-0 items-center justify-between gap-3" aria-label="Canvas toolbar">
                            <div className="flex min-w-0 items-center gap-1" role="group" aria-label="Canvas view">
                                <Button size="sm" variant={canvasView === "preview" ? "secondary" : "ghost"} className="h-8 gap-2 rounded-lg shadow-none"
                                    aria-pressed={canvasView === "preview"} onClick={() => chooseView("preview")}><EyeIcon className="size-4" />Preview</Button>
                                <Button size="sm" variant={canvasView === "code" ? "secondary" : "ghost"} className="h-8 gap-2 rounded-lg shadow-none"
                                    aria-pressed={canvasView === "code"} onClick={() => chooseView("code")}><CodeIcon className="size-4" />Code</Button>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">{actions}</div>
                        </header>}
                        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background"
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
