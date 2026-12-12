import { TreeItem } from "@/types";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { ChevronRightIcon, FileIcon, FolderIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface TreeViewProps {
    data: TreeItem[];
    value?: string | null;
    onSelect?: (value: string) => void;
}

/** File navigation is not a page sidebar: no fixed rail or global toggle. */
export const TreeView = ({ data, value, onSelect }: TreeViewProps) => (
    <nav aria-label="Project files" className="workspace-scroll h-full min-h-0 overflow-y-auto overscroll-contain p-2">
        <ul className="flex min-w-0 flex-col gap-1">
            {data.map((item, index) => <Tree key={index} item={item} selectedValue={value} onSelect={onSelect} />)}
        </ul>
    </nav>
);

interface TreeProps {
    item: TreeItem;
    selectedValue?: string | null;
    onSelect?: (value: string) => void;
    parentPath?: string;
}

const Tree = ({ item, selectedValue, onSelect, parentPath }: TreeProps) => {
    const name = Array.isArray(item) ? item[0] : item;
    const items = Array.isArray(item) && item[1] ? item[1] : [];
    const currentPath = parentPath ? `${parentPath}/${name}` : name;
    const isSelected = selectedValue === currentPath;
    const row = "h-11 w-full min-w-0 justify-start gap-2 rounded-md px-2 text-left text-sm font-normal md:h-8";
    if (!items.length) return (
        <li className="min-w-0">
            <Button variant="ghost" aria-current={isSelected ? "page" : undefined} title={currentPath}
                onClick={() => onSelect?.(currentPath)}
                className={cn(row, isSelected && "bg-accent text-accent-foreground font-medium")}>
                <FileIcon aria-hidden="true" className="size-4 shrink-0" />
                <span className="truncate">{name}</span>
            </Button>
        </li>
    );
    return (
        <li className="min-w-0">
            <Collapsible defaultOpen className="group/folder">
                <CollapsibleTrigger asChild>
                    <Button variant="ghost" className={row} title={currentPath}>
                        <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 transition-transform group-data-[state=open]/folder:rotate-90 motion-reduce:transition-none" />
                        <FolderIcon aria-hidden="true" className="size-4 shrink-0" />
                        <span className="truncate">{name}</span>
                    </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                    <ul className="ml-3 flex min-w-0 flex-col gap-1 border-l border-border/50 pl-2">
                        {items.map((child, index) => <Tree key={index} item={child as TreeItem}
                            selectedValue={selectedValue} onSelect={onSelect} parentPath={currentPath} />)}
                    </ul>
                </CollapsibleContent>
            </Collapsible>
        </li>
    );
};
