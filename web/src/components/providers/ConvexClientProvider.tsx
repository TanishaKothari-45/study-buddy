"use client";

import { ConvexReactClient } from "convex/react";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ReactNode, useMemo } from "react";
import { api } from "@convex/_generated/api";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

export function ConvexClientProvider({ children }: { children: ReactNode }) {
    const client = useMemo(() => {
        if (!convexUrl) {
            throw new Error(
                "NEXT_PUBLIC_CONVEX_URL is not set. Run `npx convex dev` in web/ to create .env.local.",
            );
        }
        return new ConvexReactClient(convexUrl);
    }, []);

    return (
        <ConvexAuthProvider client={client} api={api.auth}>
            {children}
        </ConvexAuthProvider>
    );
}
