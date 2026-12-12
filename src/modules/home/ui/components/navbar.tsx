'use client'

import Image from "next/image"
import Link from "next/link"

import { SignedIn, SignedOut, SignInButton, SignUpButton } from "@clerk/nextjs"
import { Button } from "@/components/ui/button"
import { UserControl } from "@/components/user-control"
import { ThemeToggle } from "@/components/theme-toggle"

export const Navbar = () => {
    return (
        <nav aria-label="Main navigation" className="sticky top-0 z-50 border-b bg-sidebar px-4 sm:px-6">
            <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-3">
                <Link href="/" aria-label="Bloom home" className="flex min-h-11 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-ring">
                    <Image src="/logo.svg" alt="" width={24} height={24}></Image>
                    <span className="text-lg font-semibold">Bloom</span>
                </Link>
                
                <div className="flex items-center gap-2">
                    <Button asChild variant="ghost" size="sm" className="h-11 px-2 sm:px-3">
                        <Link href="/pricing">
                            Pricing
                        </Link>
                    </Button>
                    
                    <ThemeToggle />
                    
                    <SignedOut>
                        <div className="flex gap-2">
                            <SignUpButton>
                                <Button variant="outline" size="sm" className="hidden h-11 sm:inline-flex">Sign up</Button>
                            </SignUpButton>
                            <SignInButton>
                                <Button size="sm" variant="outline" className="h-11">Sign in</Button>
                            </SignInButton>
                        </div>
                    </SignedOut>
                    
                    <SignedIn>
                        <UserControl />
                    </SignedIn>
                </div>
            </div >

        </nav >
    )
}

