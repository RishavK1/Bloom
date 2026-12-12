import {describe,expect,it,vi} from "vitest";
import type {PrismaClient} from "@prisma/client";
import {latestProjectPreview} from "../project-preview";
describe("stable project preview lookup",()=>{
  function db(owned:boolean){
    const project={findFirst:vi.fn(async()=>owned?{id:"project"}:null)};
    const fragment={findFirst:vi.fn(async()=>({id:"latest"}))};
    return {project,fragment,db:{project,fragment} as unknown as Pick<PrismaClient,"project"|"fragment">};
  }
  it("never reads another owner's source",async()=>{
    const d=db(false);
    expect(await latestProjectPreview(d.db,"project","stranger")).toBeNull();
    expect(d.fragment.findFirst).not.toHaveBeenCalled();
  });
  it("resolves the latest completed version rather than a live publication or sandbox URL",async()=>{
    const d=db(true);
    expect(await latestProjectPreview(d.db,"project","owner")).toEqual({fragment:{id:"latest"}});
    expect(d.project.findFirst).toHaveBeenCalledWith({where:{id:"project",userId:"owner"},select:{id:true}});
    expect(d.fragment.findFirst).toHaveBeenCalledWith({
      where:{message:{projectId:"project",type:"RESULT"}},orderBy:[{createdAt:"desc"},{id:"desc"}],
      select:{id:true,sandboxUrl:true},
    });
  });
});
