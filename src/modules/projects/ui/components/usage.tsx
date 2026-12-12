import Link from "next/link";
import { formatDuration, intervalToDuration } from "date-fns";
import { Button } from "@/components/ui/button";
import { useAuth } from "@clerk/nextjs";
import { useMemo } from "react";


interface Props {
    points: number;
    msBeforeNext: number;
}


export const Usage = ({ points, msBeforeNext }: Props) => {
    const {has} = useAuth();
    const hasProAccess = has?.({plan: "pro"});

    const resetTime = useMemo(()=>{
        try {
            
            return formatDuration(
                intervalToDuration({
                    start: new Date(),
                    end: new Date(Date.now() + msBeforeNext),
                }),
                {
                    format: ["months", "days", "hours"],
                }
            )
        } catch (error) {
            console.error("Error getting reset time", error);
            return "N/A";
        }
    }, [msBeforeNext])
    return (
    <div className="border-b border-border/60 pb-2">
        <div className="flex items-center gap-x-2">
            <div>
                <p className="text-xs font-medium">
                    {points}{hasProAccess ? "" : " free"} credits remaining
                </p>
                <p className="text-xs text-muted-foreground">
                    Resets in {" "}{resetTime}
                </p>
            </div>
            {!hasProAccess && (
            <Button
                asChild
                variant="outline"
                size="sm"
                className="ml-auto h-11 px-2 text-xs md:h-8">
                <Link href="/pricing">View plans</Link>
            </Button>
            )}
        </div>
    </div>
    );
}
