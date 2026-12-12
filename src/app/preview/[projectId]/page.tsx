import { ProjectPreviewView } from "@/modules/projects/ui/views/project-preview-view";
export const metadata={title:"Website preview | Bloom",robots:{index:false,follow:false}};
export default async function Page({params}:{params:Promise<{projectId:string}>}) {
  const {projectId}=await params;
  return <ProjectPreviewView projectId={projectId}/>;
}
