import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { components } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";

/**
 * Called by Convex Auth on sign-up. Sign-ups are closed unless the
 * ALLOW_SIGNUPS env var is "true", except for the very first account, so a
 * private launch can't be used by strangers on the shared Gemini key.
 */
export const createUserPassword = internalMutation({
  args: {
    method: v.object({
      name: v.literal("usernamePassword"),
      profile: v.object({}),
    }),
  },
  returns: v.id("users"),
  handler: async (ctx) => {
    const anyUser = await ctx.db.query("users").first();
    if (anyUser !== null && process.env.ALLOW_SIGNUPS !== "true") {
      throw new ConvexError("Sign-ups are closed. Ask the admin for access.");
    }
    return await ctx.db.insert("users", { createdAt: Date.now() });
  },
});

/** The signed-in user, or null. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (user === null) return null;
    const email = await ctx.runQuery(components.authUsername.public.getUsername, {
      userId,
    });
    return { id: userId, email: email ?? "", username: user.username ?? null };
  },
});

/** Set the signed-in user's display username (2-24 characters). */
export const setUsername = mutation({
  args: { username: v.string() },
  handler: async (ctx, { username }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Please log in again.");
    const name = username.trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 24) {
      throw new ConvexError("Username must be 2 to 24 characters.");
    }
    await ctx.db.patch(userId, { username: name });
    return name;
  },
});
