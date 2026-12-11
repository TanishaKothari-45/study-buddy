import { components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/**
 * Admins see internal tools such as Claude's review of each evaluation.
 * Set them on the Convex deployment, never in code (the repo is public):
 *   npx convex env set ADMIN_EMAILS "you@example.com,other@example.com"
 */
export async function isAdmin(ctx: QueryCtx | MutationCtx, userId: Id<"users">): Promise<boolean> {
  const admins = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (admins.length === 0) return false;
  const email = await ctx.runQuery(components.authUsername.public.getUsername, { userId });
  return typeof email === "string" && admins.includes(email.trim().toLowerCase());
}
