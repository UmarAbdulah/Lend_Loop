import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query } from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { fail } from "./lib/errors";
import { todayUTC } from "./lib/dates";
import { withNames } from "./lib/loans";

/** Admin: every loan. Paginated. */
export const allLoans = query({
    args: { paginationOpts: paginationOptsValidator },
    handler: async (ctx, { paginationOpts }) => {
        await requireAdmin(ctx);
        const page = await ctx.db
            .query("loans")
            .order("desc")
            .paginate(paginationOpts);
        return { ...page, page: await withNames(ctx, page.page, todayUTC()) };
    },
});

/** Admin: list users (for the Trusted Lender toggle). Paginated. */
export const listUsers = query({
    args: { paginationOpts: paginationOptsValidator },
    handler: async (ctx, { paginationOpts }) => {
        await requireAdmin(ctx);
        const page = await ctx.db
            .query("users")
            .order("desc")
            .paginate(paginationOpts);
        return {
            ...page,
            page: page.page.map((u) => ({
                _id: u._id,
                name: u.name,
                email: u.email,
                role: u.role,
                trustedLender: u.trustedLender,
            })),
        };
    },
});

/** Admin: mark / unmark a Trusted Lender. */
export const setTrustedLender = mutation({
    args: { userId: v.id("users"), trusted: v.boolean() },
    handler: async (ctx, { userId, trusted }) => {
        await requireAdmin(ctx);
        const user = await ctx.db.get(userId);
        if (!user) fail("NOT_FOUND", "User not found.");
        await ctx.db.patch(userId, { trustedLender: trusted });
    },
});