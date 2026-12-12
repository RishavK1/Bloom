import Link from "next/link"
import Image from "next/image"

export const Footer = () => {
    const currentYear = new Date().getFullYear()
    
    return (
        <footer className="mt-16 border-t bg-sidebar">
            <div className="max-w-5xl mx-auto px-4 py-8">
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                    {/* Logo & Copyright */}
                    <div className="flex items-center gap-2">
                        <Image src="/logo.svg" alt="Bloom" width={20} height={20} />
                        <span className="text-sm text-foreground">
                            © {currentYear} Bloom. All rights reserved.
                        </span>
                    </div>
                    
                    {/* Links */}
                    <div className="flex items-center gap-6 text-sm">
                        <Link 
                            href="/pricing" 
                            className="inline-flex min-h-11 items-center rounded-md text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                        >
                            Pricing
                        </Link>
                    </div>
                </div>
            </div>
        </footer>
    )
}
