import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";
import { fail } from "./errors";
import { rangesOverlap } from "./dates";

type Ctx = QueryCtx | MutationCtx;
type LoanStatus = Doc<"loans">["status"];

/** The only status changes allowed */
const TRANSITIONS: Record<LoanStatus, LoanStatus[]> = {
    pending: ["approved", "declined", "cancelled"],
    approved: ["returned"],
    declined: [],
    returned: [],
    cancelled: [],
};

export function assertTransition(from: LoanStatus, to: LoanStatus) {
    if (!TRANSITIONS[from].includes(to)) {
        fail("CONFLICT", `Can't change a ${from} request to ${to}.`);
    }
}

export async function getLoanOrFail(ctx: Ctx, loanId: Id<"loans">) {
    const loan = await ctx.db.get(loanId);
    if (!loan) fail("NOT_FOUND", "Request not found.");
    return loan;
}

export async function loansForTool(
    ctx: Ctx,
    toolId: Id<"tools">,
    status: LoanStatus
) {
    return await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) =>
            q.eq("toolId", toolId).eq("status", status)
        )
        .collect();
}

/** Tool is already lended . */
export function isOut(loan: Doc<"loans">, today: string): boolean {
    return loan.status === "approved" && loan.startDate <= today;
}

export function isOverdue(loan: Doc<"loans">, today: string): boolean {
    return loan.status === "approved" && loan.endDate < today;
}


export function clashesWithApproved(
    loan: Doc<"loans">,
    start: string,
    end: string,
    today: string
): boolean {
    const effectiveEnd = loan.endDate < today ? today : loan.endDate;
    return rangesOverlap(loan.startDate, effectiveEnd, start, end);
}

/** Add display names instead of ids */
export async function withNames(
    ctx: Ctx,
    loans: Doc<"loans">[],
    today: string
) {
    return await Promise.all(
        loans.map(async (loan) => {
            const [tool, borrower, lender] = await Promise.all([
                ctx.db.get(loan.toolId),
                ctx.db.get(loan.borrowerId),
                ctx.db.get(loan.lenderId),
            ]);
            return {
                ...loan,
                toolName: tool?.name ?? "Removed tool",
                toolRemoved: !tool || tool.removedAt !== undefined,
                borrowerName: borrower?.name ?? "Neighbor",
                lenderName: lender?.name ?? "Neighbor",
                lenderTrusted: lender?.trustedLender ?? false,
                isOverdue: isOverdue(loan, today),
            };
        })
    );
}