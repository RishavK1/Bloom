"use client"

import { useInfiniteQuery } from "@tanstack/react-query"
import { useTRPC } from "@/trpc/client"
import { useUser } from "@clerk/nextjs"
import { Loader2Icon } from "lucide-react"
import { ProjectCard } from "./project-card"
import { ProjectListSkeleton } from "./project-skeleton"
import { Button } from "@/components/ui/button"

const PROJECTS_PAGE_SIZE = 9;

export const ProjectsList = () => {

    const trpc = useTRPC();
    const {user} = useUser();
    const {
        data,
        isLoading,
        fetchNextPage,
        hasNextPage,
        isFetchingNextPage,
        isError,
        refetch,
    } = useInfiniteQuery(
        trpc.projects.getMany.infiniteQueryOptions(
            { limit: PROJECTS_PAGE_SIZE },
            { getNextPageParam: (lastPage) => lastPage.nextCursor, enabled: Boolean(user) }
        )
    );

    if(!user) return null;

    if(isLoading) {
        return <ProjectListSkeleton />
    }

    const projects = data?.pages.flatMap((page) => page.items) ?? [];

    return (
        <section aria-label="Your projects"
            className="flex w-full flex-col gap-6 border-t pt-8"
        >
            <h2 className="text-lg font-semibold">Your projects</h2>
            {isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm">
                <p>Projects could not be loaded.</p>
                <Button variant="outline" className="h-11" onClick={() => void refetch()}>Try again</Button>
            </div>}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {
                     !isError && projects.length === 0 && (
                         <div className="col-span-full rounded-xl border border-dashed px-6 py-12">
                             <p className="text-sm">Your first project starts with a prompt above.</p>
                        </div>
                    )
                }
                {projects.map((project) => (
                    <ProjectCard key={project.id} project={project} />
                ))}
            </div>
            {hasNextPage && (
                <div className="flex justify-center pt-2">
                    <Button
                        variant="outline"
                        className="h-11"
                        onClick={() => fetchNextPage()}
                        disabled={isFetchingNextPage}
                    >
                        {isFetchingNextPage && <Loader2Icon className="size-4 motion-safe:animate-spin" />}
                        {isFetchingNextPage ? "Loading..." : "Load more"}
                    </Button>
                </div>
            )}
        </section>
    )
}
