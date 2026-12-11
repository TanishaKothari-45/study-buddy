"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/context/AuthContext";

/** Set or change the short name shown in the profile chip. */
export function UsernameModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
    const { user, setUsername } = useAuth();
    const [value, setValue] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [pending, setPending] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setValue(user?.full_name ?? "");
            setError(null);
        }
    }, [isOpen, user?.full_name]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setPending(true);
        const result = await setUsername(value);
        setPending(false);
        if (result.error) setError(result.error);
        else onClose();
    };

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-2xl">
                <DialogHeader>
                    <DialogTitle>{user?.full_name ? "Change username" : "Set a username"}</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="space-y-1.5">
                        <Label htmlFor="profile-username">Username</Label>
                        <Input
                            id="profile-username"
                            autoComplete="nickname"
                            value={value}
                            onChange={(e) => setValue(e.target.value)}
                            required
                            minLength={2}
                            maxLength={24}
                            className="h-11 text-base sm:text-sm"
                        />
                        <p className="text-xs text-muted-foreground">2 to 24 characters. Shown instead of your email.</p>
                    </div>
                    {error && (
                        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                            {error}
                        </p>
                    )}
                    <Button type="submit" disabled={pending} className="h-11 w-full">
                        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
                    </Button>
                </form>
            </DialogContent>
        </Dialog>
    );
}
