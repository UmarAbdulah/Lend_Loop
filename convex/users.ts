import { ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";


// checks for the admin
function isAdminEmail(email: string | undefined, verified: boolean | undefined) {
    if (!email || !verified) return false;
    const admins = (process.env.ADMIN_EMAILS ?? "")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
    return admins.includes(email.toLowerCase());
}

// current user's record, creating it if necessary
export const store = mutation({
    args: {},
    handler: async (ctx) => {
        const identity = await ctx.auth.getUserIdentity();
        if (!identity) throw new ConvexError("Not authenticated");

        const email = identity.email ?? "";
        const name = identity.name || email.split("@")[0] || "Neighbor";
        const role = isAdminEmail(identity.email, identity.emailVerified)
            ? "admin"
            : "user";

        const existing = await ctx.db
            .query("users")
            .withIndex("by_token", (q) =>
                q.eq("tokenIdentifier", identity.tokenIdentifier)
            )
            .unique();

        if (existing) {
            if (
                existing.name !== name ||
                existing.email !== email ||
                existing.role !== role
            ) {
                await ctx.db.patch(existing._id, { name, email, role });
            }
            return existing._id;
        }

        return await ctx.db.insert("users", {
            tokenIdentifier: identity.tokenIdentifier,
            name,
            email,
            role,
            trustedLender: false,
        });
    },
});

// The current user's own record
export const me = query({
    args: {},
    handler: async (ctx) => {
        const identity = await ctx.auth.getUserIdentity();
        if (!identity) return null;
        return await ctx.db
            .query("users")
            .withIndex("by_token", (q) =>
                q.eq("tokenIdentifier", identity.tokenIdentifier)
            )
            .unique();
    },
});