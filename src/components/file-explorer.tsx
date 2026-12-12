import { CopyCheckIcon, CopyIcon } from "lucide-react";

import { useState, useMemo, useCallback, Fragment } from "react";

import { Button } from "./ui/button";
import { CodeView } from "./code-view";
import { useIsMobile } from "@/hooks/use-mobile";

import {
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,

} from "./ui/resizable";

import {
    Breadcrumb,
    BreadcrumbItem,
    BreadcrumbList,
    BreadcrumbPage,
    BreadcrumbSeparator,
    BreadcrumbEllipsis,
} from "./ui/breadcrumb";
import { Hint } from "./hint";
import { convertFilesToTreeItems } from "@/lib/utils";
import { TreeView } from "./tree-view";

type FileCollection = { [path: string]: string };

function getLanguageFromFileExplorer(filename: string): string {
    const extension = filename.split(".").pop()?.toLowerCase();
    return extension || "text";
}

interface FileBreadcrumbProps {
    filePath: string;
}

const FileBreadcrumb = ({ filePath }: FileBreadcrumbProps) => {
    const pathSegments = filePath.split("/");
    const maxSegments = 3;

    const renderBreadrumbItems = () => {
        if (pathSegments.length <= maxSegments) {
            return pathSegments.map((segment, index) => {
                const isLast = index === pathSegments.length - 1;

                return (
                    <Fragment key={index}>
                        <BreadcrumbItem >
                            {
                                isLast ? (
                                    <BreadcrumbPage className="font-medium" >{segment}</BreadcrumbPage>
                                ) : (
                                    <span className="text-muted-foreground">{segment}</span>
                                )
                            }
                        </BreadcrumbItem>
                        {!isLast && <BreadcrumbSeparator />}
                    </Fragment>
                )
            })
        }
        else {
            const firstSegment = pathSegments[0];
            const lastSegment = pathSegments[pathSegments.length - 1];

            return (
                <>
                    <BreadcrumbItem>
                        <span className="text-muted-foreground">{firstSegment}</span>
                        <BreadcrumbSeparator />
                        <BreadcrumbItem>
                            <BreadcrumbEllipsis />
                        </BreadcrumbItem>
                        <BreadcrumbSeparator />
                        <BreadcrumbItem>
                            <BreadcrumbPage className="font-medium">{lastSegment}</BreadcrumbPage>
                        </BreadcrumbItem>
                    </BreadcrumbItem>
                </>
            )
        }
    }
    return (
        <Breadcrumb>
            <BreadcrumbList>
                {renderBreadrumbItems()}
            </BreadcrumbList>
        </Breadcrumb>
    )
}

interface FileExplorerProps {
    files: FileCollection;
}
export const FileExplorer = ({ files }: FileExplorerProps) => {
    const isMobile = useIsMobile();
    const [copied, setCopied] = useState(false);
    const [selectedFiles, setSelectedFiles] = useState<string | null>(() => {
        const fileKeys = Object.keys(files);
        return fileKeys.includes("app/page.tsx") ? "app/page.tsx" : fileKeys[0] ?? null;
    });
    const treeData = useMemo(() => {
        return convertFilesToTreeItems(files);
    }, [files]);

    const handleFileSelect = useCallback((
        filePath: string
    ) => {
        if (Object.hasOwn(files, filePath)) {
            setSelectedFiles(filePath);
        }
    }, [files]);

    const handleCopy = useCallback(() => {
        if (selectedFiles) {

            navigator.clipboard.writeText(files[selectedFiles]);
            setCopied(true);
            setTimeout(() => {
                setCopied(false);
            }, 2000);
        }
    }, [selectedFiles, files]);
    return (
        <ResizablePanelGroup direction={isMobile ? "vertical" : "horizontal"}>
            <ResizablePanel
                defaultSize={isMobile ? 35 : 30}
                minSize={isMobile ? 15 : 30}
                maxSize={isMobile ? 60 : undefined}
                className="min-h-0 overflow-auto bg-sidebar"
            >
                <TreeView
                    data={treeData}
                    value={selectedFiles}
                    onSelect={handleFileSelect}
                />

            </ResizablePanel>
            <ResizableHandle className="hover:bg-primary transition-colors" />
            <ResizablePanel defaultSize={isMobile ? 65 : 70} minSize={isMobile ? 30 : 50} >
                {
                    selectedFiles && Object.hasOwn(files, selectedFiles) ? (
                        <div className="flex h-full min-h-0 min-w-0 flex-col">
                            <div className="flex h-12 shrink-0 items-center justify-between gap-x-2 border-b bg-sidebar px-4">
                                <FileBreadcrumb filePath={selectedFiles} />
                                <Hint text="Copied to clipboard" side="bottom">
                                    <Button
                                        variant="outline"
                                        size="icon"
                                        className="ml-auto size-8 shrink-0"
                                        aria-label={copied ? "File copied" : "Copy file"}
                                        onClick={handleCopy}
                                        disabled={copied}

                                    >
                                        {copied ? <CopyCheckIcon /> : <CopyIcon />}
                                    </Button>
                                </Hint>
                            </div>
                            <div className="flex min-h-0 flex-1 overflow-auto">
                                <CodeView
                                    code={files[selectedFiles]}
                                    lang={getLanguageFromFileExplorer(selectedFiles)}
                                />
                            </div>
                        </div>
                    ) : (
                        <div className="flex h-full items-center justify-center text-muted-foreground">
                            <p>Select a file to view the code</p>
                        </div>
                    )
                }
            </ResizablePanel>
        </ResizablePanelGroup>
    )
}
