import { Navbar } from "@/modules/home/ui/components/navbar";
import { Footer } from "@/modules/home/ui/components/footer";

interface Props {
    children: React.ReactNode;
}

const Layout = ({ children }: Props) => {
    return (
        <div className="flex min-h-dvh flex-col bg-sidebar">
            <Navbar />
            <main className="flex flex-1 flex-col px-4 pb-8 sm:px-6">
                {children}
            </main>
            <Footer />
        </div>
    )
}

export default Layout;
