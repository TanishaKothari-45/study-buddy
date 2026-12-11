"use client";

import { ConvexReactClient } from "convex/react";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ReactNode, useMemo } from "react";
import { api } from "@convex/_generated/api";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

export function ConvexClientProvider({ children }: { children: ReactNode }) {
    const client = useMemo(() => (convexUrl ? new ConvexReactClient(convexUrl) : null), []);

    if (!client) {
        return (
            <div style={{ padding: 32, fontFamily: "system-ui" }}>
                NEXT_PUBLIC_CONVEX_URL is not set. Run <code>npx convex dev</code> in <code>web/</code> to create{" "}
                <code>.env.local</code>, then restart the frontend.
            </div>
        );
    }

    return (
        <ConvexAuthProvider client={client} api={api.auth}>
            {children}
        </ConvexAuthProvider>
    );
}
