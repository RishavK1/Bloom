import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/db";
import { createSourceZip } from "@/lib/source-zip";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ fragmentId: string }> },
) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { fragmentId } = await params;
  const fragment = await prisma.fragment.findFirst({
    where: { id: fragmentId, message: { project: { userId } } },
    select: { files: true, snapshotComplete: true },
  });
  if (!fragment) return new Response("Version not found", { status: 404 });
  const zip = createSourceZip(fragment.files, fragment.snapshotComplete);
  return new Response(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="bloom-source.zip"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
