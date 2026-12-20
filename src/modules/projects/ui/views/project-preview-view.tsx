"use client";

import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "@/trpc/client";
import { FragmentWeb } from "../components/fragment-web";
import { Button } from "@/components/ui/button";
import { PREVIEW_POLL_INTERVAL_MS } from "../polling";

/** Stable owner-only URL; the isolated iframe follows completed versions, not in-flight writes. */
export function ProjectPreviewView({projectId}:{projectId:string}) {
  const trpc=useTRPC();
  const query=useQuery({
    ...trpc.fragments.latestPreview.queryOptions({projectId}),
    refetchInterval:PREVIEW_POLL_INTERVAL_MS,refetchIntervalInBackground:false,refetchOnWindowFocus:"always",retry:false,
  });
  if(query.isPending)return <main role="status" className="flex h-dvh items-center justify-center text-sm">Opening preview…</main>;
  if(query.isError)return <main role="alert" className="flex h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
    <p className="text-sm">Preview could not be loaded. Sign in as the project owner and try again.</p>
    <Button variant="outline" onClick={()=>void query.refetch()}>Try again</Button>
  </main>;
  if(!query.data.fragment)return <main role="status" className="flex h-dvh items-center justify-center p-6 text-sm">Your preview will appear after the first version finishes.</main>;
  return <main className="h-dvh w-full overflow-hidden">
    <FragmentWeb key={query.data.fragment.id} data={query.data.fragment} projectId={projectId} standalone />
  </main>;
}
