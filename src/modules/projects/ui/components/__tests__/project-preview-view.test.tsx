// @vitest-environment jsdom
import {cleanup,render,screen} from "@testing-library/react";
import {afterEach,describe,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({state:{} as Record<string,unknown>,options:{} as Record<string,unknown>}));
vi.mock("@/trpc/client",()=>({useTRPC:()=>({fragments:{latestPreview:{queryOptions:(input:unknown)=>({queryKey:["preview",input]})}}})}));
vi.mock("@tanstack/react-query",()=>({useQuery:(options:Record<string,unknown>)=>{mocks.options=options;return mocks.state;}}));
vi.mock("../fragment-web",()=>({FragmentWeb:({data,projectId,standalone}:{data:{id:string};projectId:string;standalone?:boolean})=><div data-testid="canvas" data-standalone={standalone}>{projectId}:{data.id}</div>}));
import {ProjectPreviewView} from "../../views/project-preview-view";
afterEach(cleanup);
describe("stable preview page",()=>{
  it("follows the latest completed version without changing the project's URL",()=>{
    mocks.state={data:{fragment:{id:"version-1"}}};
    const view=render(<ProjectPreviewView projectId="same-project"/>);
    expect(screen.getByTestId("canvas")).toHaveTextContent("same-project:version-1");
    expect(screen.getByTestId("canvas")).toHaveAttribute("data-standalone","true");
    expect(mocks.options).toMatchObject({refetchInterval:300000,refetchIntervalInBackground:false,refetchOnWindowFocus:"always",retry:false});
    mocks.state={data:{fragment:{id:"version-2"}}};
    view.rerender(<ProjectPreviewView projectId="same-project"/>);
    expect(screen.getByTestId("canvas")).toHaveTextContent("same-project:version-2");
  });
  it("does not load a canvas before any version finishes",()=>{
    mocks.state={data:{fragment:null}};
    render(<ProjectPreviewView projectId="same-project"/>);
    expect(screen.getByRole("status")).toHaveTextContent("first version finishes");
    expect(screen.queryByTestId("canvas")).toBeNull();
  });
  it("does not expose a stale canvas after an authorization or lookup failure",()=>{
    mocks.state={isError:true,refetch:vi.fn()};
    render(<ProjectPreviewView projectId="same-project"/>);
    expect(screen.getByRole("alert")).toHaveTextContent("project owner");
    expect(screen.queryByTestId("canvas")).toBeNull();
  });
});
