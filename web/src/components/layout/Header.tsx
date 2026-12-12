"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { History, User, LogOut, Key, PenLine } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { ApiKeyModal } from "@/components/layout/ApiKeyModal";
import { UsernameModal } from "@/components/layout/UsernameModal";
import { useAuth } from "@/context/AuthContext";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";

export function Header() {
    const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);
    const [isUsernameModalOpen, setIsUsernameModalOpen] = useState(false);
    const [selectValue, setSelectValue] = useState<string>("");
    const { user, logout, isLoading } = useAuth();
    const router = useRouter();

    const handleProfileAction = (value: string) => {
        if (value === "api-key") {
            setIsApiKeyModalOpen(true);
            // Reset select value so it can be selected again
            setTimeout(() => setSelectValue(""), 100);
        } else if (value === "username") {
            setIsUsernameModalOpen(true);
            setTimeout(() => setSelectValue(""), 100);
        } else if (value === "logout") {
            logout();
        }
    };

    const handleLoginClick = () => {
        router.push("/login");
    };

    return (
        <>
            <header className="sticky top-0 z-30 w-full border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
                <div className="flex h-16 items-center justify-end gap-2 px-4 sm:px-6">
                    {!isLoading && user && (
                        <Link
                            href="/answers"
                            className="mr-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
                        >
                            <History className="h-4 w-4" />
                            <span>My answers</span>
                        </Link>
                    )}
                    <ThemeToggle />
                    
                    {!isLoading && (
                        <>
                            {user ? (
                                <Select value={selectValue} onValueChange={handleProfileAction}>
                                    <SelectTrigger className="w-auto min-w-0 max-w-[160px] sm:max-w-[220px]">
                                        <div className="flex min-w-0 items-center gap-2">
                                            <div className="h-6 w-6 shrink-0 rounded-full bg-primary/10 flex items-center justify-center">
                                                <User className="h-4 w-4 text-primary" />
                                            </div>
                                            <span className="min-w-0 truncate text-sm font-medium" title={user.full_name || user.email}>
                                                {user.full_name || user.email.split("@")[0]}
                                            </span>
                                        </div>
                                    </SelectTrigger>
                                    <SelectContent className="bg-card z-50">
                                        <SelectItem value="info" disabled>
                                            <div className="flex min-w-0 max-w-[240px] flex-col space-y-1 py-1">
                                                <p className="truncate text-sm font-medium leading-none">
                                                    {user.full_name || "Account"}
                                                </p>
                                                <p className="truncate text-xs leading-none text-muted-foreground">
                                                    {user.email}
                                                </p>
                                            </div>
                                        </SelectItem>
                                        <SelectItem value="username">
                                            <div className="flex items-center">
                                                <PenLine className="mr-2 h-4 w-4" />
                                                <span>{user.full_name ? "Change username" : "Set username"}</span>
                                            </div>
                                        </SelectItem>
                                        <SelectItem value="api-key">
                                            <div className="flex items-center">
                                                <Key className="mr-2 h-4 w-4" />
                                                <span>Manage API Key</span>
                                            </div>
                                        </SelectItem>
                                        <SelectItem value="logout">
                                            <div className="flex items-center text-red-600 dark:text-red-400">
                                                <LogOut className="mr-2 h-4 w-4" />
                                                <span>Logout</span>
                                            </div>
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                            ) : (
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={handleLoginClick}
                                    title="Login / Sign up"
                                >
                                    <User className="h-5 w-5" />
                                    <span className="sr-only">Login / Sign up</span>
                                </Button>
                            )}
                        </>
                    )}
                </div>
            </header>
            
            <UsernameModal isOpen={isUsernameModalOpen} onClose={() => setIsUsernameModalOpen(false)} />
            <ApiKeyModal
                isOpen={isApiKeyModalOpen}
                onClose={() => setIsApiKeyModalOpen(false)}
            />
        </>
    );
}
