"use client";

import { Suspense, useState } from "react";
import type { Fragment } from "@prisma/client";
import { ErrorBoundary } from "react-error-boundary";
import { FileExplorer } from "@/components/file-explorer";
import { UserControl } from "@/components/user-control";
import { MessagesContainer } from "../components/messages-container";
import { ProjectHeader } from "../components/project-header";
import { FragmentWeb } from "../components/fragment-web";
import { MessagesLoadingSpinner } from "../components/project-loading";
import { VersionActions } from "../components/version-actions";
import { PublishMenu } from "../components/publish-menu";
import { DownloadSource } from "../components/download-source";
import { WorkspaceLayout } from "../components/workspace-layout";

export function ProjectView({ projectId }: { projectId: string }) {
    const [activeFragment, setActiveFragment] = useState<Fragment | null>(null);
    return (
        <WorkspaceLayout
            projectMenu={<>
                <div className="min-w-0 flex-1"><ProjectHeader projectId={projectId} /></div>
                <div className="hidden shrink-0 pl-2 md:block"><UserControl /></div>
            </>}
            actions={<>
                {activeFragment && <VersionActions key={`share-${activeFragment.id}`} fragment={activeFragment} />}
                <PublishMenu key={`publish-${activeFragment?.id ?? "empty"}`} projectId={projectId} fragment={activeFragment} />
            </>}
            chat={
                <ErrorBoundary fallback={<p role="alert" className="p-4 text-sm">The conversation could not be loaded. Refresh to try again.</p>}>
                    <Suspense fallback={<MessagesLoadingSpinner />}>
                        <MessagesContainer projectId={projectId} activeFragment={activeFragment} setActiveFragment={setActiveFragment} />
                    </Suspense>
                </ErrorBoundary>
            }
            preview={activeFragment ? <FragmentWeb key={activeFragment.id} data={activeFragment} projectId={projectId} /> : <EmptyCanvas />}
            code={activeFragment ? <>
                <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4">
                    <span className="min-w-0 truncate text-sm font-medium" title={activeFragment.title}>Source code</span>
                    <DownloadSource fragmentId={activeFragment.id} />
                </div>
                <div className="min-h-0 flex-1">
                    <FileExplorer key={activeFragment.id} files={activeFragment.files as Record<string, string>} />
                </div>
            </> : <EmptyCanvas />}
        />
    );
}

function EmptyCanvas() {
    return (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
            <h2 className="text-base font-medium">Your website will appear here</h2>
            <p className="max-w-sm text-sm">Describe what you want to build, or select a version from the conversation.</p>
        </div>
    );
}
