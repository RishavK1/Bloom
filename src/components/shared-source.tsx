"use client";

import { useState } from "react";

/** Untrusted source is rendered as text, never HTML or executable content. */
export function SharedSource({ files }: { files: Record<string, string> }) {
    const paths = Object.keys(files).sort();
    const [selected, setSelected] = useState(paths[0] ?? "");
    return (
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border" aria-label="Shared source files">
            <div className="flex flex-wrap items-center gap-3 border-b bg-sidebar p-4">
                <label htmlFor="shared-source-file" className="text-sm font-medium">File</label>
                <select
                    id="shared-source-file"
                    className="h-11 min-w-0 max-w-full flex-1 rounded-md border bg-background px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                    value={selected}
                    onChange={(event) => setSelected(event.target.value)}
                >
                    {paths.map((path) => <option key={path} value={path}>{path}</option>)}
                </select>
            </div>
            <pre className="min-h-0 flex-1 overflow-auto p-4 text-sm leading-relaxed" tabIndex={0} aria-label={selected || "No source files"}>
                <code>{files[selected] ?? "No source files are available."}</code>
            </pre>
        </section>
    );
}
