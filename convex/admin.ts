import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { todayUTC } from "./lib/dates";
import { withNames } from "./lib/loans";
import { authorize } from "./lib/policy";
import { logAdminAction } from "./lib/audit";

/** Admin: every loan. Paginated (see POLICY["admin.viewAllLoans"]). */
export const allLoans = query({
    args: { paginationOpts: paginationOptsValidator },
    handler: async (ctx, { paginationOpts }) => {
        const me = await requireUser(ctx);
        authorize("admin.viewAllLoans", me, undefined);

        const page = await ctx.db
            .query("loans")
            .order("desc")
            .paginate(paginationOpts);
        return { ...page, page: await withNames(ctx, page.page, todayUTC()) };
    },
});

/** Admin: list users for the Trusted Lender toggle. Paginated (see POLICY["admin.listUsers"]). */
export const listUsers = query({
    args: { paginationOpts: paginationOptsValidator },
    handler: async (ctx, { paginationOpts }) => {
        const me = await requireUser(ctx);
        authorize("admin.listUsers", me, undefined);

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

/** Admin: mark / unmark a Trusted Lender (see POLICY["admin.setTrustedLender"]). */
export const setTrustedLender = mutation({
    args: { userId: v.id("users"), trusted: v.boolean() },
    handler: async (ctx, { userId, trusted }) => {
        const me = await requireUser(ctx);
        authorize("admin.setTrustedLender", me, undefined);

        const user = await ctx.db.get(userId);
        if (!user) fail("NOT_FOUND", "User not found.");
        if (user.trustedLender === trusted) return; // no change → nothing to save or log

        await ctx.db.patch(userId, { trustedLender: trusted });
        await logAdminAction(ctx, me, {
            action: "set_trusted_lender",
            targetType: "user",
            targetId: userId,
            detail: `${trusted ? "Marked" : "Unmarked"} ${user.name} as Trusted Lender`,
        });
    },
});

/** Admin: the audit log, newest first. Paginated (see POLICY["admin.viewAuditLog"]). */
export const auditLog = query({
    args: { paginationOpts: paginationOptsValidator },
    handler: async (ctx, { paginationOpts }) => {
        const me = await requireUser(ctx);
        authorize("admin.viewAuditLog", me, undefined);

        const page = await ctx.db
            .query("auditLog")
            .order("desc")
            .paginate(paginationOpts);

        return {
            ...page,
            page: await Promise.all(
                page.page.map(async (entry) => {
                    const actor = await ctx.db.get(entry.actorId);
                    return {
                        _id: entry._id,
                        at: entry._creationTime,
                        actorName: actor?.name ?? "Unknown admin",
                        action: entry.action,
                        targetType: entry.targetType,
                        detail: entry.detail,
                    };
                })
            ),
        };
    },
});