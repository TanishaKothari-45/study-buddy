/**
 * Feature gating for staged launches.
 *
 * NEXT_PUBLIC_ENABLED_FEATURES is a comma-separated list, e.g. "evaluation"
 * for the evaluation-only launch. "all" enables every feature.
 * Unset means the current launch (evaluation only), so a local run looks like production.
 * Keep the names in sync with ENABLED_FEATURES in backend/app/api/v1/router.py.
 */
export type Feature =
    | "dashboard"
    | "upload"
    | "evaluation"
    | "knowledge"
    | "chat"
    | "prelims"
    | "mains";

export const FEATURE_ROUTES: Record<Feature, string> = {
    dashboard: "/",
    upload: "/upload",
    evaluation: "/evaluate",
    knowledge: "/training-data",
    chat: "/chat",
    prelims: "/mock-test",
    mains: "/mains-answer",
};

const ALL_FEATURES = Object.keys(FEATURE_ROUTES) as Feature[];

/** What ships today. Used when NEXT_PUBLIC_ENABLED_FEATURES is not set. */
const LAUNCHED = "evaluation";

function parseEnabled(raw: string | undefined): Set<Feature> {
    const value = (raw?.trim() || LAUNCHED).toLowerCase();
    if (value === "all") return new Set(ALL_FEATURES);
    return new Set(
        value
            .split(",")
            .map((f) => f.trim())
            .filter((f): f is Feature => (ALL_FEATURES as string[]).includes(f)),
    );
}

export const ENABLED_FEATURES = parseEnabled(process.env.NEXT_PUBLIC_ENABLED_FEATURES);

export function isFeatureEnabled(feature: Feature): boolean {
    return ENABLED_FEATURES.has(feature);
}

/** The route signed-in users land on: the dashboard, or the first enabled feature. */
export function homeRoute(): string {
    if (isFeatureEnabled("dashboard")) return "/";
    const first = ALL_FEATURES.find((f) => ENABLED_FEATURES.has(f));
    return first ? FEATURE_ROUTES[first] : "/";
}

/** Whether a pathname belongs to a feature that is switched off. */
export function isRouteDisabled(pathname: string): boolean {
    return ALL_FEATURES.some((feature) => {
        if (ENABLED_FEATURES.has(feature)) return false;
        const route = FEATURE_ROUTES[feature];
        return route === "/" ? pathname === "/" : pathname === route || pathname.startsWith(`${route}/`);
    });
}
