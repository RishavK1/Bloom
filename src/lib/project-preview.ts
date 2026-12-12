import type { PrismaClient } from "@prisma/client";

/** Owner-only current preview. Publishing deliberately does not use this pointer. */
export async function latestProjectPreview(db: Pick<PrismaClient,"project"|"fragment">,projectId:string,userId:string) {
  const project=await db.project.findFirst({where:{id:projectId,userId},select:{id:true}});
  if(!project)return null;
  return {fragment:await db.fragment.findFirst({
    where:{message:{projectId,type:"RESULT"}},
    orderBy:[{createdAt:"desc"},{id:"desc"}],
    select:{id:true,sandboxUrl:true},
  })};
}
