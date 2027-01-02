import { Doc } from "../_generated/dataModel";
import { fail } from "./errors";

type User = Doc<"users">;
type Tool = Doc<"tools">;
type Loan = Doc<"loans">;

// ── Small, readable building blocks ──────────────────────────
const isAdmin = (u: User) => u.role === "admin";
const ownsTool = (u: User, t: Tool) => t.ownerId === u._id;
const isLender = (u: User, l: Loan) => l.lenderId === u._id;
const isBorrower = (u: User, l: Loan) => l.borrowerId === u._id;

// ── Which resource each action is checked against ────────────
type Resources = {
    "tool.create": undefined;
    "tool.update": Tool;
    "tool.remove": Tool;
    "loan.request": Tool;
    "loan.approve": Loan;
    "loan.decline": Loan;
    "loan.cancel": Loan;
    "loan.markReturned": Loan;
    "admin.viewAllLoans": undefined;
    "admin.listUsers": undefined;
    "admin.setTrustedLender": undefined;
    "admin.viewAuditLog": undefined;
};

export type Action = keyof Resources;

type Rule<R> = {
    who: string; // human-readable, for docs and README
    allow: (user: User, resource: R) => boolean;
    message: string; // shown when denied
};

/**
 * THE access policy. Every permission in LendLoop is defined here.
 * Functions call authorize(action, user, resource) instead of writing their own checks.
 * Business rules (dates, overlaps, status changes) live in the functions, not here.
 */
export const POLICY: { [A in Action]: Rule<Resources[A]> } = {
    "tool.create": {
        who: "Any signed-in user",
        allow: () => true,
        message: "You can't create tools.",
    },
    "tool.update": {
        who: "Tool owner only",
        allow: (u, t) => ownsTool(u, t),
        message: "You can only edit your own tools.",
    },
    "tool.remove": {
        who: "Tool owner or admin",
        allow: (u, t) => ownsTool(u, t) || isAdmin(u),
        message: "You can only remove your own tools.",
    },
    "loan.request": {
        who: "Any signed-in user except the tool owner",
        allow: (u, t) => !ownsTool(u, t),
        message: "You can't borrow your own tool.",
    },
    "loan.approve": {
        who: "Lender (tool owner) only",
        allow: (u, l) => isLender(u, l),
        message: "Only the tool's owner can approve this request.",
    },
    "loan.decline": {
        who: "Lender (tool owner) only",
        allow: (u, l) => isLender(u, l),
        message: "Only the tool's owner can decline this request.",
    },
    "loan.cancel": {
        who: "Borrower only",
        allow: (u, l) => isBorrower(u, l),
        message: "You can only cancel your own requests.",
    },
    "loan.markReturned": {
        who: "Lender or admin",
        allow: (u, l) => isLender(u, l) || isAdmin(u),
        message: "Only the tool's owner can mark it returned.",
    },
    "admin.viewAllLoans": {
        who: "Admin only",
        allow: (u) => isAdmin(u),
        message: "Admins only.",
    },
    "admin.listUsers": {
        who: "Admin only",
        allow: (u) => isAdmin(u),
        message: "Admins only.",
    },
    "admin.setTrustedLender": {
        who: "Admin only",
        allow: (u) => isAdmin(u),
        message: "Admins only.",
    },
    "admin.viewAuditLog": {
        who: "Admin only",
        allow: (u) => isAdmin(u),
        message: "Admins only.",
    },
};

/** Throws FORBIDDEN unless the policy allows this user to do this action. */
export function authorize<A extends Action>(
    action: A,
    user: User,
    resource: Resources[A]
): void {
    const rule = POLICY[action];
    if (!rule.allow(user, resource)) fail("FORBIDDEN", rule.message);
}