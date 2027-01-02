import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query } from "./_generated/server";
import { categoryValidator, conditionValidator } from "./lib/validators";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { cleanText } from "./lib/validation";
import { todayUTC } from "./lib/dates";
import { isOut, loansForTool } from "./lib/loans";
import { toToolCard } from "./lib/tools";
import { authorize } from "./lib/policy";
import { logAdminAction } from "./lib/audit";

/** PUBLIC: available tools, name + category ONLY (no owner info). Paginated. */
export const listPublic = query({
    args: { paginationOpts: paginationOptsValidator },
    handler: async (ctx, { paginationOpts }) => {
        const today = todayUTC();
        const page = await ctx.db
            .query("tools")
            .order("desc")
            .filter((q) => q.eq(q.field("removedAt"), undefined))
            .paginate(paginationOpts);

        const items = await Promise.all(
            page.page.map(async (tool) => {
                const approved = await loansForTool(ctx, tool._id, "approved");
                if (approved.some((l) => isOut(l, today))) return null; // on loan → hide
                return { _id: tool._id, name: tool.name, category: tool.category };
            })
        );

        return {
            ...page,
            page: items.filter((t): t is NonNullable<typeof t> => t !== null),
        };
    },
});

/** SIGNED IN: all tools with availability, optional category filter. Paginated. */
export const list = query({
    args: {
        category: v.optional(categoryValidator),
        paginationOpts: paginationOptsValidator,
    },
    handler: async (ctx, { category, paginationOpts }) => {
        const me = await requireUser(ctx);
        const today = todayUTC();

        const page = category
            ? await ctx.db
                .query("tools")
                .withIndex("by_category", (q) => q.eq("category", category))
                .order("desc")
                .filter((q) => q.eq(q.field("removedAt"), undefined))
                .paginate(paginationOpts)
            : await ctx.db
                .query("tools")
                .order("desc")
                .filter((q) => q.eq(q.field("removedAt"), undefined))
                .paginate(paginationOpts);

        return {
            ...page,
            page: await Promise.all(
                page.page.map((tool) => toToolCard(ctx, tool, me._id, today))
            ),
        };
    },
});

/** SIGNED IN: my own tools (small list, not paginated). */
export const myListings = query({
    args: {},
    handler: async (ctx) => {
        const me = await requireUser(ctx);
        const tools = await ctx.db
            .query("tools")
            .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
            .order("desc")
            .collect();
        return tools.filter((t) => t.removedAt === undefined);
    },
});

const toolFields = {
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
};

export const create = mutation({
    args: toolFields,
    handler: async (ctx, args) => {
        const me = await requireUser(ctx);
        authorize("tool.create", me, undefined);
        return await ctx.db.insert("tools", {
            ownerId: me._id, // owner = caller, never taken from args
            name: cleanText(args.name, "Name", { max: 80 }),
            category: args.category,
            condition: args.condition,
            description: cleanText(args.description, "Description", { max: 500 }),
        });
    },
});

/** Owner only (see POLICY["tool.update"]). */
export const update = mutation({
    args: { toolId: v.id("tools"), ...toolFields },
    handler: async (ctx, { toolId, ...fields }) => {
        const me = await requireUser(ctx);
        const tool = await ctx.db.get(toolId);
        if (!tool || tool.removedAt !== undefined) fail("NOT_FOUND", "Tool not found.");
        authorize("tool.update", me, tool);

        await ctx.db.patch(toolId, {
            name: cleanText(fields.name, "Name", { max: 80 }),
            category: fields.category,
            condition: fields.condition,
            description: cleanText(fields.description, "Description", { max: 500 }),
        });
    },
});

/** Owner OR admin (see POLICY["tool.remove"]). Soft delete; pending requests are auto-declined. */
export const remove = mutation({
    args: { toolId: v.id("tools") },
    handler: async (ctx, { toolId }) => {
        const me = await requireUser(ctx);
        const tool = await ctx.db.get(toolId);
        if (!tool || tool.removedAt !== undefined) fail("NOT_FOUND", "Tool not found.");
        authorize("tool.remove", me, tool);

        // Business rule (not a permission): owners must wait until the tool is back.
        // Admins can still remove it for moderation.
        const isAdmin = me.role === "admin";
        const approved = await loansForTool(ctx, toolId, "approved");
        if (approved.length > 0 && !isAdmin) {
            fail("CONFLICT", "This tool has an approved loan. Mark it returned first.");
        }

        const now = Date.now();
        const pending = await loansForTool(ctx, toolId, "pending");
        for (const loan of pending) {
            await ctx.db.patch(loan._id, { status: "declined", decidedAt: now });
            // Step 5: notify borrower that the request was declined
        }
        await ctx.db.patch(toolId, { removedAt: now });

        // Audit: only when an admin uses admin power on someone else's tool.
        if (isAdmin && tool.ownerId !== me._id) {
            const owner = await ctx.db.get(tool.ownerId);
            await logAdminAction(ctx, me, {
                action: "remove_tool",
                targetType: "tool",
                targetId: toolId,
                detail: `Removed "${tool.name}" (owner: ${owner?.name ?? "unknown"})`,
            });
        }
    },
});