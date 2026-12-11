"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useAuthActions, useAuthToken } from "@convex-dev/auth/react";
import {
    useSignInWithUsernamePassword,
    useSignUpWithUsernamePassword,
} from "@convex-dev/auth/methods/username-password/react";
import { api } from "@convex/_generated/api";
import { useMainsAnswerStore, useChatStore, useMockTestStore, useEvaluateAnswerStore } from "@/stores";
import { getReturnUrl, clearReturnUrl } from "@/lib/authHandler";
import { homeRoute } from "@/lib/features";

/**
 * Login is handled by Convex Auth (email + password). This context keeps the
 * interface the pages already use, so they did not need to change.
 */

interface UserProfile {
    id: string;
    email: string;
    full_name?: string;
    /** Evaluation runs on the server's Gemini key, so a personal key is not needed. */
    has_gemini_api_key?: boolean;
}

type ApiKeyStatus = "unknown" | "valid" | "invalid";

interface AuthContextType {
    user: UserProfile | null;
    session: null;
    login: (email: string, password: string) => Promise<{ error: string | null }>;
    loginWithGoogle: () => Promise<void>;
    signup: (email: string, password: string, username?: string) => Promise<{ error: string | null }>;
    setUsername: (username: string) => Promise<{ error: string | null }>;
    logout: () => Promise<void>;
    isLoading: boolean;
    refreshUser: (skipVerification?: boolean) => Promise<void>;
    verifyApiKey: () => Promise<boolean>;
    isApiKeyValid: ApiKeyStatus;
    setIsApiKeyValid: (valid: ApiKeyStatus) => void;
    getToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Turn a Convex Auth user error code into a sentence for the form. */
function describeAuthError(userError: { error: string; [k: string]: unknown }): string {
    switch (userError.error) {
        case "USER_NOT_FOUND":
        case "INVALID_CREDENTIALS":
            return "That email and password don't match an account.";
        case "USERNAME_TAKEN":
            return "An account with this email already exists. Try logging in.";
        case "RATE_LIMITED":
            return "Too many attempts. Wait a minute and try again.";
        case "PASSWORD_TOO_SHORT":
            return `Password must be at least ${userError.minimumLength ?? 8} characters.`;
        case "PASSWORD_TOO_LONG":
            return "That password is too long.";
        case "PASSWORD_TOO_COMMON":
            return "That password is too common. Pick a less guessable one.";
        case "USERNAME_HAS_INVALID_CHARACTERS":
        case "USERNAME_HAS_SURROUNDING_WHITESPACE":
            return "That email address isn't valid.";
        case "OTHER_ERROR": {
            const cause = userError.cause as { data?: unknown; message?: string } | undefined;
            if (typeof cause?.data === "string") return cause.data;
            return "Something went wrong. Check your connection and try again.";
        }
        default:
            return "Something went wrong. Please try again.";
    }
}

function clearStores() {
    useMainsAnswerStore.getState().clear();
    useMainsAnswerStore.getState().clearHistory?.();
    useChatStore.getState().startNewChat();
    useMockTestStore.getState().resetTest();
    useEvaluateAnswerStore.getState().reset();
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const { isLoading: authLoading, isAuthenticated } = useConvexAuth();
    const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
    const { signOut } = useAuthActions();
    const token = useAuthToken();
    const { signIn } = useSignInWithUsernamePassword(api.auth);
    const { signUp } = useSignUpWithUsernamePassword(api.auth);

    const user: UserProfile | null =
        isAuthenticated && me ? { id: me.id, email: me.email, full_name: me.username ?? undefined, has_gemini_api_key: true } : null;
    const isLoading = authLoading || (isAuthenticated && me === undefined);

    // After a fresh sign-in, go back to where the user was headed.
    const wasAuthenticated = useRef<boolean | null>(null);
    useEffect(() => {
        if (authLoading) return;
        if (wasAuthenticated.current === false && isAuthenticated) {
            clearStores();
            const returnUrl = getReturnUrl();
            clearReturnUrl();
            router.push(returnUrl === "/" || returnUrl === "/dashboard" ? homeRoute() : returnUrl);
        }
        wasAuthenticated.current = isAuthenticated;
    }, [authLoading, isAuthenticated, router]);

    const normalizeEmail = (email: string) => email.trim().toLowerCase();

    const login = useCallback(
        async (email: string, password: string) => {
            const result = await signIn({ username: normalizeEmail(email), password });
            return { error: result.status === "complete" ? null : describeAuthError(result.userError) };
        },
        [signIn],
    );

    const saveUsername = useMutation(api.users.setUsername);
    const setUsername = useCallback(
        async (username: string) => {
            try {
                await saveUsername({ username });
                return { error: null };
            } catch (e) {
                const data = (e as { data?: unknown }).data;
                return { error: typeof data === "string" ? data : "Couldn't save the username. Try again." };
            }
        },
        [saveUsername],
    );

    // The username typed at sign-up is saved once the new account is signed in.
    const pendingUsername = useRef<string | null>(null);
    useEffect(() => {
        const name = pendingUsername.current;
        if (!name || !me || me.username) return;
        pendingUsername.current = null;
        void saveUsername({ username: name }).catch(() => {});
    }, [me, saveUsername]);

    const signup = useCallback(
        async (email: string, password: string, username?: string) => {
            pendingUsername.current = username?.trim() || null;
            const result = await signUp({ username: normalizeEmail(email), password });
            if (result.status !== "complete") pendingUsername.current = null;
            return { error: result.status === "complete" ? null : describeAuthError(result.userError) };
        },
        [signUp],
    );

    const loginWithGoogle = useCallback(async () => {
        throw new Error("Google sign-in isn't set up yet.");
    }, []);

    const logout = useCallback(async () => {
        clearStores();
        await signOut();
        router.push("/login");
    }, [signOut, router]);

    const refreshUser = useCallback(async () => {}, []);
    const verifyApiKey = useCallback(async () => true, []);
    const setIsApiKeyValid = useCallback(() => {}, []);
    const getToken = useCallback(async () => token, [token]);

    return (
        <AuthContext.Provider
            value={{
                user,
                session: null,
                login,
                loginWithGoogle,
                signup,
                setUsername,
                logout,
                isLoading,
                refreshUser,
                verifyApiKey,
                isApiKeyValid: "valid",
                setIsApiKeyValid,
                getToken,
            }}
        >
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error("useAuth must be used within an AuthProvider");
    }
    return context;
}
