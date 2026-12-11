"use client";

import React, { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { BookOpen, Loader2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Mode = "login" | "signup";

const COPY: Record<Mode, { title: string; subtitle: string; cta: string; pending: string }> = {
    login: {
        title: "Welcome back",
        subtitle: "Log in to get your answers evaluated.",
        cta: "Log in",
        pending: "Logging in…",
    },
    signup: {
        title: "Create your account",
        subtitle: "Get examiner-style feedback on your Mains answers.",
        cta: "Create account",
        pending: "Creating account…",
    },
};

export function AuthForm({ mode }: { mode: Mode }) {
    const { login, signup } = useAuth();
    const [email, setEmail] = useState("");
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [pending, setPending] = useState(false);
    const copy = COPY[mode];

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setPending(true);
        try {
            const result = mode === "login" ? await login(email, password) : await signup(email, password, username);
            if (result.error) setError(result.error);
            // On success the auth provider redirects.
        } finally {
            setPending(false);
        }
    };

    return (
        <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-ev-bg px-4">
            <div
                aria-hidden
                className="pointer-events-none absolute -top-40 left-1/2 h-[480px] w-[480px] -translate-x-1/2 rounded-full bg-ev-accent/10 blur-3xl"
            />
            <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, ease: "easeOut" }}
                className="relative w-full max-w-sm rounded-2xl border border-ev-border bg-ev-surface p-8 shadow-sm"
            >
                <div className="mb-6 flex flex-col items-center text-center">
                    <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-ev-accent shadow-sm">
                        <BookOpen className="h-5 w-5 text-white" />
                    </div>
                    <h1 className="text-xl font-semibold text-ev-text">{copy.title}</h1>
                    <p className="mt-1 text-sm text-ev-muted">{copy.subtitle}</p>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                    {mode === "signup" && (
                        <div className="space-y-1.5">
                            <Label htmlFor="username">Username</Label>
                            <Input
                                id="username"
                                autoComplete="nickname"
                                placeholder="What should we call you?"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                required
                                minLength={2}
                                maxLength={24}
                                className="h-11 text-base sm:text-sm"
                            />
                        </div>
                    )}
                    <div className="space-y-1.5">
                        <Label htmlFor="email">Email</Label>
                        <Input
                            id="email"
                            type="email"
                            autoComplete="email"
                            placeholder="you@example.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            required
                            className="h-11 text-base sm:text-sm"
                        />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="password">Password</Label>
                        <Input
                            id="password"
                            type="password"
                            autoComplete={mode === "login" ? "current-password" : "new-password"}
                            minLength={mode === "signup" ? 10 : undefined}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            className="h-11 text-base sm:text-sm"
                        />
                        {mode === "signup" && (
                            <p className="text-xs text-ev-muted/70">At least 10 characters.</p>
                        )}
                    </div>

                    {error && (
                        <motion.p
                            initial={{ opacity: 0, y: -4 }}
                            animate={{ opacity: 1, y: 0 }}
                            role="alert"
                            className="rounded-lg border border-ev-danger/30 bg-ev-danger/10 px-3 py-2 text-sm text-ev-danger"
                        >
                            {error}
                        </motion.p>
                    )}

                    <Button
                        type="submit"
                        disabled={pending}
                        className="h-11 w-full bg-ev-accent font-semibold text-white hover:bg-ev-accent-hover"
                    >
                        {pending ? (
                            <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {copy.pending}
                            </>
                        ) : (
                            copy.cta
                        )}
                    </Button>
                </form>

                <p className="mt-6 text-center text-sm text-ev-muted">
                    {mode === "login" ? (
                        <>
                            New here?{" "}
                            <Link href="/signup" className="font-medium text-ev-accent-hover hover:underline">
                                Create an account
                            </Link>
                        </>
                    ) : (
                        <>
                            Already have an account?{" "}
                            <Link href="/login" className="font-medium text-ev-accent-hover hover:underline">
                                Log in
                            </Link>
                        </>
                    )}
                </p>
            </motion.div>
        </div>
    );
}
