import { MutationCtx, QueryCtx } from "../_generated/server";
import { Doc } from "../_generated/dataModel";
import { fail } from "./errors";

type Ctx = QueryCtx | MutationCtx;

/** The signed-in user's row, or null. */
export async function getCurrentUser(ctx: Ctx): Promise<Doc<"users"> | null> {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    return await ctx.db
        .query("users")
        .withIndex("by_token", (q) =>
            q.eq("tokenIdentifier", identity.tokenIdentifier)
        )
        .unique();
}

/** Must be signed in (and stored in Convex). */
export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
    const user = await getCurrentUser(ctx);
    if (!user) fail("UNAUTHENTICATED", "Please sign in to continue.");
    return user;
}

/** Must be signed in AND an admin. */
export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
    const user = await requireUser(ctx);
    if (user.role !== "admin") fail("FORBIDDEN", "Admins only.");
    return user;
}