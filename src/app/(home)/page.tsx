import { ProjectForm } from "@/modules/home/ui/components/project-form";
import { ProjectsList } from "@/modules/home/ui/components/projects-list";

const Page = () => {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col">
      <section className="mx-auto w-full max-w-3xl space-y-8 py-16 sm:py-24">
        <div className="space-y-3">
          <h1 className="text-balance text-center text-3xl font-semibold tracking-tight sm:text-4xl">What do you want to build?</h1>
          <p className="text-center text-base text-foreground">Describe your website. Build it with Bloom.</p>
        </div>
        <ProjectForm />
      </section>
      <ProjectsList/>
    </div>
  )
}

export default Page;
