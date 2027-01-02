import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import {
    MAX_LOAN_DAYS,
    daysInclusive,
    isValidDate,
    rangesOverlap,
    todayUTC,
} from "./lib/dates";
import {
    assertTransition,
    clashesWithApproved,
    getLoanOrFail,
    loansForTool,
    withNames,
} from "./lib/loans";
import { authorize } from "./lib/policy";
import { logAdminAction } from "./lib/audit";

/** Borrower asks for a tool for a date range (see POLICY["loan.request"]). */
export const request = mutation({
    args: {
        toolId: v.id("tools"),
        startDate: v.string(),
        endDate: v.string(),
    },
    handler: async (ctx, { toolId, startDate, endDate }) => {
        const me = await requireUser(ctx);
        const today = todayUTC();

        const tool = await ctx.db.get(toolId);
        if (!tool || tool.removedAt !== undefined) fail("NOT_FOUND", "Tool not found.");
        authorize("loan.request", me, tool);

        if (!isValidDate(startDate) || !isValidDate(endDate))
            fail("INVALID_INPUT", "Please pick valid dates.");
        if (startDate > endDate)
            fail("INVALID_INPUT", "End date must be on or after the start date.");
        if (startDate < today) fail("INVALID_INPUT", "Start date can't be in the past.");
        if (daysInclusive(startDate, endDate) > MAX_LOAN_DAYS)
            fail("INVALID_INPUT", `Loans can be at most ${MAX_LOAN_DAYS} days.`);

        const approved = await loansForTool(ctx, toolId, "approved");
        if (approved.some((l) => clashesWithApproved(l, startDate, endDate, today)))
            fail("CONFLICT", "The tool is already booked for some of those dates.");

        const pendingForTool = await loansForTool(ctx, toolId, "pending");
        const duplicate = pendingForTool.some(
            (l) =>
                l.borrowerId === me._id &&
                rangesOverlap(l.startDate, l.endDate, startDate, endDate)
        );
        if (duplicate)
            fail("CONFLICT", "You already have a pending request for these dates.");

        const loanId = await ctx.db.insert("loans", {
            toolId,
            borrowerId: me._id,
            lenderId: tool.ownerId, // copied from the tool, never from args
            startDate,
            endDate,
            status: "pending",
        });
        // Step 5: schedule n8n notification to the lender
        return loanId;
    },
});

/** Lender approves (see POLICY["loan.approve"]). Overlapping pending requests are auto-declined. */
export const approve = mutation({
    args: { loanId: v.id("loans") },
    handler: async (ctx, { loanId }) => {
        const me = await requireUser(ctx);
        const today = todayUTC();
        const loan = await getLoanOrFail(ctx, loanId);
        authorize("loan.approve", me, loan);
        assertTransition(loan.status, "approved");

        const tool = await ctx.db.get(loan.toolId);
        if (!tool || tool.removedAt !== undefined)
            fail("CONFLICT", "This tool is no longer listed.");
        if (loan.endDate < today)
            fail("CONFLICT", "The dates for this request have already passed.");

        const approved = await loansForTool(ctx, loan.toolId, "approved");
        if (
            approved.some((l) =>
                clashesWithApproved(l, loan.startDate, loan.endDate, today)
            )
        )
            fail("CONFLICT", "These dates overlap a loan you already approved.");

        const now = Date.now();
        await ctx.db.patch(loanId, { status: "approved", decidedAt: now });
        // Step 5: notify borrower (approved)

        const pending = await loansForTool(ctx, loan.toolId, "pending");
        for (const other of pending) {
            if (
                other._id !== loanId &&
                rangesOverlap(other.startDate, other.endDate, loan.startDate, loan.endDate)
            ) {
                await ctx.db.patch(other._id, { status: "declined", decidedAt: now });
                // Step 5: notify that borrower (declined)
            }
        }
    },
});

/** Lender declines (see POLICY["loan.decline"]). */
export const decline = mutation({
    args: { loanId: v.id("loans") },
    handler: async (ctx, { loanId }) => {
        const me = await requireUser(ctx);
        const loan = await getLoanOrFail(ctx, loanId);
        authorize("loan.decline", me, loan);
        assertTransition(loan.status, "declined");
        await ctx.db.patch(loanId, { status: "declined", decidedAt: Date.now() });
        // Step 5: notify borrower (declined)
    },
});

/** Borrower cancels their own request, only while pending (see POLICY["loan.cancel"]). */
export const cancel = mutation({
    args: { loanId: v.id("loans") },
    handler: async (ctx, { loanId }) => {
        const me = await requireUser(ctx);
        const loan = await getLoanOrFail(ctx, loanId);
        authorize("loan.cancel", me, loan);
        assertTransition(loan.status, "cancelled");
        await ctx.db.patch(loanId, { status: "cancelled", cancelledAt: Date.now() });
        // Step 5: notify lender (request cancelled)
    },
});

/** Lender or admin marks the tool as returned (see POLICY["loan.markReturned"]). */
export const markReturned = mutation({
    args: { loanId: v.id("loans") },
    handler: async (ctx, { loanId }) => {
        const me = await requireUser(ctx);
        const loan = await getLoanOrFail(ctx, loanId);
        authorize("loan.markReturned", me, loan);
        assertTransition(loan.status, "returned");
        await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });

        // Audit: only when an admin acts on someone else's loan.
        if (me.role === "admin" && loan.lenderId !== me._id) {
            const [tool, lender] = await Promise.all([
                ctx.db.get(loan.toolId),
                ctx.db.get(loan.lenderId),
            ]);
            await logAdminAction(ctx, me, {
                action: "mark_returned",
                targetType: "loan",
                targetId: loanId,
                detail: `Marked "${tool?.name ?? "a tool"}" returned on behalf of ${lender?.name ?? "the lender"}`,
            });
        }
        // Step 5: notify borrower (returned)
    },
});

/** Things I asked to borrow. Paginated. */
export const myRequests = query({
    args: { paginationOpts: paginationOptsValidator },
    handler: async (ctx, { paginationOpts }) => {
        const me = await requireUser(ctx);
        const page = await ctx.db
            .query("loans")
            .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
            .order("desc")
            .paginate(paginationOpts);
        return { ...page, page: await withNames(ctx, page.page, todayUTC()) };
    },
});

/** Requests for my tools. Paginated. */
export const incoming = query({
    args: { paginationOpts: paginationOptsValidator },
    handler: async (ctx, { paginationOpts }) => {
        const me = await requireUser(ctx);
        const page = await ctx.db
            .query("loans")
            .withIndex("by_lender", (q) => q.eq("lenderId", me._id))
            .order("desc")
            .paginate(paginationOpts);
        return { ...page, page: await withNames(ctx, page.page, todayUTC()) };
    },
});