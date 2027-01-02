/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import {
    daysInclusive,
    isValidDate,
    rangesOverlap,
} from "./lib/dates";
import { POLICY } from "./lib/policy";
import type { FunctionReturnType } from "convex/server";
import type { Doc, Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");

// "Today" is frozen at 2 Jan 2027 so date rules are predictable.
const TODAY = "2027-01-02";
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
});
afterEach(() => {
    vi.useRealTimers();
});

const PAGE = { paginationOpts: { numItems: 10, cursor: null } };

const drill = {
    name: "Cordless Drill",
    category: "power_tools" as const,
    condition: "good" as const,
    description: "18V drill with two batteries",
};

/** Expect a ConvexError with this code, e.g. "FORBIDDEN". */
async function expectCode(p: Promise<unknown>, code: string) {
    await expect(p).rejects.toThrow(new RegExp(`"code":\\s*"${code}"`));
}

/** Fresh fake database with 3 users: A (admin), B and C (users). */
async function setup() {
    const t = convexTest(schema, modules);

    const makeUser = async (name: string, role: "admin" | "user") => {
        const subject = `user_${name}`;
        const issuer = "https://test.clerk.accounts.dev";
        const tokenIdentifier = `${issuer}|${subject}`;
        const id = await t.run((ctx) =>
            ctx.db.insert("users", {
                tokenIdentifier,
                name,
                email: `${name}@test.com`,
                role,
                trustedLender: false,
            })
        );
        return { id, as: t.withIdentity({ subject, issuer, tokenIdentifier, name }) };
    };

    const A = await makeUser("alice", "admin");
    const B = await makeUser("bob", "user");
    const C = await makeUser("cara", "user");
    return { t, A, B, C };
}

// ─────────────────────────────────────────────
// Date helpers (pure functions)
// ─────────────────────────────────────────────
describe("date helpers", () => {
    test("isValidDate accepts real dates and rejects bad ones", () => {
        expect(isValidDate("2027-01-05")).toBe(true);
        expect(isValidDate("2027-02-31")).toBe(false);
        expect(isValidDate("2027-13-01")).toBe(false);
        expect(isValidDate("5/1/2027")).toBe(false);
    });

    test("daysInclusive counts both ends", () => {
        expect(daysInclusive("2027-01-05", "2027-01-07")).toBe(3);
        expect(daysInclusive("2027-01-05", "2027-01-05")).toBe(1);
    });

    test("rangesOverlap detects shared days", () => {
        expect(rangesOverlap("2027-01-03", "2027-01-05", "2027-01-05", "2027-01-08")).toBe(true);
        expect(rangesOverlap("2027-01-03", "2027-01-04", "2027-01-05", "2027-01-08")).toBe(false);
        expect(rangesOverlap("2027-01-01", "2027-01-10", "2027-01-04", "2027-01-06")).toBe(true);
    });
});

// ─────────────────────────────────────────────
// A. Tools: create / edit
// ─────────────────────────────────────────────
describe("tools: create and edit", () => {
    test("#1 signed-in user can create a tool", async () => {
        const { A } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        expect(toolId).toBeTruthy();
    });

    test("#2 empty name is rejected", async () => {
        const { A } = await setup();
        await expectCode(
            A.as.mutation(api.tools.create, { ...drill, name: "   " }),
            "INVALID_INPUT"
        );
    });

    test("#19 description over 500 characters is rejected", async () => {
        const { A } = await setup();
        await expectCode(
            A.as.mutation(api.tools.create, { ...drill, description: "x".repeat(501) }),
            "INVALID_INPUT"
        );
    });

    test("#33 logged-out user cannot create a tool", async () => {
        const { t } = await setup();
        await expectCode(t.mutation(api.tools.create, drill), "UNAUTHENTICATED");
    });

    test("#20 owner can edit own tool", async () => {
        const { t, A } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        await A.as.mutation(api.tools.update, { toolId, ...drill, name: "Better Drill" });
        const tool = await t.run((ctx) => ctx.db.get(toolId));
        expect(tool?.name).toBe("Better Drill");
    });

    test("#5 user cannot edit someone else's tool", async () => {
        const { t, A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        await expectCode(
            B.as.mutation(api.tools.update, { toolId, ...drill, name: "Hacked" }),
            "FORBIDDEN"
        );
        const tool = await t.run((ctx) => ctx.db.get(toolId));
        expect(tool?.name).toBe("Cordless Drill");
    });

    test("#21 admin cannot edit someone else's tool", async () => {
        const { A, B } = await setup();
        const toolB = await B.as.mutation(api.tools.create, drill);
        await expectCode(
            A.as.mutation(api.tools.update, { toolId: toolB, ...drill, name: "Admin edit" }),
            "FORBIDDEN"
        );
    });
});

// ─────────────────────────────────────────────
// B. Tools: lists and privacy
// ─────────────────────────────────────────────
describe("tools: lists and privacy", () => {
    test("#3 public list returns only _id, name, category", async () => {
        const { t, A } = await setup();
        await A.as.mutation(api.tools.create, drill);
        const res = await t.query(api.tools.listPublic, PAGE);
        expect(res.page).toHaveLength(1);
        expect(Object.keys(res.page[0]).sort()).toEqual(["_id", "category", "name"]);
    });

    test("#4 full list requires sign-in", async () => {
        const { t } = await setup();
        await expectCode(t.query(api.tools.list, PAGE), "UNAUTHENTICATED");
    });

    test("#34 category filter returns only that category", async () => {
        const { A } = await setup();
        await A.as.mutation(api.tools.create, drill);
        await A.as.mutation(api.tools.create, { ...drill, name: "Rake", category: "garden" });
        const res = await A.as.query(api.tools.list, { category: "garden", ...PAGE });
        expect(res.page.map((t) => t.name)).toEqual(["Rake"]);
    });

    test("#31a myListings shows only my own tools", async () => {
        const { A, B } = await setup();
        await A.as.mutation(api.tools.create, drill);
        await B.as.mutation(api.tools.create, { ...drill, name: "Bob's Saw" });
        const mine = await B.as.query(api.tools.myListings, {});
        expect(mine.map((t) => t.name)).toEqual(["Bob's Saw"]);
    });

    test("#32 pagination returns every tool across pages", async () => {
        const { A } = await setup();
        await A.as.mutation(api.tools.create, { ...drill, name: "One" });
        await A.as.mutation(api.tools.create, { ...drill, name: "Two" });

        const names: string[] = [];
        let cursor: string | null = null;
        let isDone = false;
        while (!isDone) {
            const res: FunctionReturnType<typeof api.tools.list> = await A.as.query(
                api.tools.list,
                { paginationOpts: { numItems: 1, cursor } }
            );
            expect(res.page.length).toBeLessThanOrEqual(1);
            names.push(...res.page.map((t) => t.name));
            cursor = res.continueCursor;
            isDone = res.isDone;
        }
        expect(names.sort()).toEqual(["One", "Two"]);
    });
});

// ─────────────────────────────────────────────
// C. Borrow requests
// ─────────────────────────────────────────────
describe("loans: requests", () => {
    test("#6 user can request someone else's tool", async () => {
        const { t, A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        const loanId = await B.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        const loan = await t.run((ctx) => ctx.db.get(loanId));
        expect(loan?.status).toBe("pending");
        expect(loan?.lenderId).toBe(A.id);
        expect(loan?.borrowerId).toBe(B.id);
    });

    test("#7 cannot borrow own tool", async () => {
        const { A } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        await expectCode(
            A.as.mutation(api.loans.request, { toolId, startDate: "2027-01-10", endDate: "2027-01-12" }),
            "FORBIDDEN"
        );
    });

    test("#8 past, impossible and too-long dates are rejected", async () => {
        const { A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        const req = (startDate: string, endDate: string) =>
            B.as.mutation(api.loans.request, { toolId, startDate, endDate });

        await expectCode(req("2026-12-01", "2026-12-03"), "INVALID_INPUT"); // past
        await expectCode(req("2027-02-31", "2027-03-02"), "INVALID_INPUT"); // not a real date
        await expectCode(req("2027-01-10", "2027-02-20"), "INVALID_INPUT"); // > 30 days
    });

    test("#26 end date before start date is rejected", async () => {
        const { A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        await expectCode(
            B.as.mutation(api.loans.request, { toolId, startDate: "2027-01-12", endDate: "2027-01-10" }),
            "INVALID_INPUT"
        );
    });

    test("#35 request starting today is allowed", async () => {
        const { A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        const loanId = await B.as.mutation(api.loans.request, {
            toolId, startDate: TODAY, endDate: "2027-01-03",
        });
        expect(loanId).toBeTruthy();
    });

    test("#9 duplicate pending request is rejected", async () => {
        const { A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        const args = { toolId, startDate: "2027-01-10", endDate: "2027-01-12" };
        await B.as.mutation(api.loans.request, args);
        await expectCode(B.as.mutation(api.loans.request, args), "CONFLICT");
    });

    test("#31b-d request lists show only my own data, with no emails", async () => {
        const { A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        await B.as.mutation(api.loans.request, { toolId, startDate: "2027-01-10", endDate: "2027-01-12" });

        const bobRequests = await B.as.query(api.loans.myRequests, PAGE);
        expect(bobRequests.page).toHaveLength(1);
        expect(bobRequests.page[0].toolName).toBe("Cordless Drill");
        expect(JSON.stringify(bobRequests.page)).not.toContain("@test.com");

        const aliceIncoming = await A.as.query(api.loans.incoming, PAGE);
        expect(aliceIncoming.page).toHaveLength(1);
        expect(aliceIncoming.page[0].borrowerName).toBe("bob");

        const bobIncoming = await B.as.query(api.loans.incoming, PAGE);
        expect(bobIncoming.page).toHaveLength(0);
    });
});

// ─────────────────────────────────────────────
// D. Approve / decline
// ─────────────────────────────────────────────
describe("loans: approve and decline", () => {
    async function pendingLoan() {
        const ctx = await setup();
        const toolId = await ctx.A.as.mutation(api.tools.create, drill);
        const loanId = await ctx.B.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        return { ...ctx, toolId, loanId };
    }

    test("#10 borrower cannot approve", async () => {
        const { B, loanId } = await pendingLoan();
        await expectCode(B.as.mutation(api.loans.approve, { loanId }), "FORBIDDEN");
    });

    test("#29 borrower cannot decline", async () => {
        const { B, loanId } = await pendingLoan();
        await expectCode(B.as.mutation(api.loans.decline, { loanId }), "FORBIDDEN");
    });

    test("#11 owner can approve", async () => {
        const { t, A, loanId } = await pendingLoan();
        await A.as.mutation(api.loans.approve, { loanId });
        const loan = await t.run((ctx) => ctx.db.get(loanId));
        expect(loan?.status).toBe("approved");
        expect(loan?.decidedAt).toBeDefined();
    });

    test("#13 cannot approve twice", async () => {
        const { A, loanId } = await pendingLoan();
        await A.as.mutation(api.loans.approve, { loanId });
        await expectCode(A.as.mutation(api.loans.approve, { loanId }), "CONFLICT");
    });

    test("#30 cannot decline an approved loan", async () => {
        const { A, loanId } = await pendingLoan();
        await A.as.mutation(api.loans.approve, { loanId });
        await expectCode(A.as.mutation(api.loans.decline, { loanId }), "CONFLICT");
    });

    test("#12 overlapping request after approval is rejected", async () => {
        const { A, B, toolId, loanId } = await pendingLoan();
        await A.as.mutation(api.loans.approve, { loanId });
        await expectCode(
            B.as.mutation(api.loans.request, { toolId, startDate: "2027-01-11", endDate: "2027-01-13" }),
            "CONFLICT"
        );
    });

    test("#28 approving one request auto-declines overlapping pending ones", async () => {
        const { t, A, B, C } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        const loanB = await B.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-15", endDate: "2027-01-17",
        });
        const loanC = await C.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-16", endDate: "2027-01-18",
        });
        await A.as.mutation(api.loans.approve, { loanId: loanB });

        const [b, c] = await t.run(async (ctx) => [
            await ctx.db.get(loanB),
            await ctx.db.get(loanC),
        ]);
        expect(b?.status).toBe("approved");
        expect(c?.status).toBe("declined");
    });
});

// ─────────────────────────────────────────────
// E. Returns
// ─────────────────────────────────────────────
describe("loans: returns", () => {
    async function approvedLoan() {
        const ctx = await setup();
        const toolId = await ctx.A.as.mutation(api.tools.create, drill);
        const loanId = await ctx.B.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        await ctx.A.as.mutation(api.loans.approve, { loanId });
        return { ...ctx, toolId, loanId };
    }

    test("#14 borrower cannot mark returned", async () => {
        const { B, loanId } = await approvedLoan();
        await expectCode(B.as.mutation(api.loans.markReturned, { loanId }), "FORBIDDEN");
    });

    test("#15 owner can mark returned", async () => {
        const { t, A, loanId } = await approvedLoan();
        await A.as.mutation(api.loans.markReturned, { loanId });
        const loan = await t.run((ctx) => ctx.db.get(loanId));
        expect(loan?.status).toBe("returned");
        expect(loan?.returnedAt).toBeDefined();
    });

    test("#37 admin can mark someone else's loan returned", async () => {
        const { t, A, B, C } = await setup();
        const toolB = await B.as.mutation(api.tools.create, drill);
        const loanId = await C.as.mutation(api.loans.request, {
            toolId: toolB, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        await B.as.mutation(api.loans.approve, { loanId });
        await A.as.mutation(api.loans.markReturned, { loanId }); // A is admin, not the lender
        const loan = await t.run((ctx) => ctx.db.get(loanId));
        expect(loan?.status).toBe("returned");
    });

    test("#36 tool on loan today shows on_loan and is hidden from public list", async () => {
        const { t, A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        const loanId = await B.as.mutation(api.loans.request, {
            toolId, startDate: TODAY, endDate: "2027-01-04",
        });
        await A.as.mutation(api.loans.approve, { loanId });

        const list = await A.as.query(api.tools.list, PAGE);
        expect(list.page[0].status).toBe("on_loan");

        const publicList = await t.query(api.tools.listPublic, PAGE);
        expect(publicList.page).toHaveLength(0);
    });
});

// ─────────────────────────────────────────────
// F. Removing tools
// ─────────────────────────────────────────────
describe("tools: remove", () => {
    test("#22 user cannot remove someone else's tool", async () => {
        const { A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        await expectCode(B.as.mutation(api.tools.remove, { toolId }), "FORBIDDEN");
    });

    test("#23 owner cannot remove a tool with an approved loan", async () => {
        const { B, C } = await setup();
        const toolId = await B.as.mutation(api.tools.create, drill); // B = normal user
        const loanId = await C.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        await B.as.mutation(api.loans.approve, { loanId });
        await expectCode(B.as.mutation(api.tools.remove, { toolId }), "CONFLICT");
    });

    test("#23b admin CAN remove a tool with an approved loan", async () => {
        const { t, A, B, C } = await setup();
        const toolId = await B.as.mutation(api.tools.create, drill);
        const loanId = await C.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        await B.as.mutation(api.loans.approve, { loanId });
        await A.as.mutation(api.tools.remove, { toolId }); // admin override
        const tool = await t.run((ctx) => ctx.db.get(toolId));
        expect(tool?.removedAt).toBeDefined();
    });

    test("#24 removing a tool auto-declines its pending requests", async () => {
        const { t, A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        const loanId = await B.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        await A.as.mutation(api.tools.remove, { toolId });

        const [tool, loan] = await t.run(async (ctx) => [
            await ctx.db.get(toolId),
            await ctx.db.get(loanId),
        ]);
        expect(tool?.removedAt).toBeDefined();
        expect(loan?.status).toBe("declined");
    });

    test("#27 cannot request a removed tool", async () => {
        const { A, B } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        await A.as.mutation(api.tools.remove, { toolId });
        await expectCode(
            B.as.mutation(api.loans.request, { toolId, startDate: "2027-01-10", endDate: "2027-01-12" }),
            "NOT_FOUND"
        );
    });

    test("#25 removed tools are hidden from the public list", async () => {
        const { t, A } = await setup();
        const toolId = await A.as.mutation(api.tools.create, drill);
        await A.as.mutation(api.tools.remove, { toolId });
        const res = await t.query(api.tools.listPublic, PAGE);
        expect(res.page).toHaveLength(0);
    });

    test("#18 admin can remove anyone's tool", async () => {
        const { t, A, B } = await setup();
        const toolB = await B.as.mutation(api.tools.create, drill);
        await A.as.mutation(api.tools.remove, { toolId: toolB });
        const tool = await t.run((ctx) => ctx.db.get(toolB));
        expect(tool?.removedAt).toBeDefined();
    });
});

// ─────────────────────────────────────────────
// G. Admin
// ─────────────────────────────────────────────
describe("admin", () => {
    test("#16 non-admins cannot use admin functions", async () => {
        const { B } = await setup();
        await expectCode(B.as.query(api.admin.allLoans, PAGE), "FORBIDDEN");
        await expectCode(B.as.query(api.admin.listUsers, PAGE), "FORBIDDEN");
        await expectCode(B.as.query(api.admin.auditLog, PAGE), "FORBIDDEN");
        await expectCode(
            B.as.mutation(api.admin.setTrustedLender, { userId: B.id, trusted: true }),
            "FORBIDDEN"
        );
    });

    test("#17 admin can mark a Trusted Lender and see all loans", async () => {
        const { t, A, B } = await setup();
        await A.as.mutation(api.admin.setTrustedLender, { userId: B.id, trusted: true });
        const bob = await t.run((ctx) => ctx.db.get(B.id));
        expect(bob?.trustedLender).toBe(true);

        const toolId = await A.as.mutation(api.tools.create, drill);
        await B.as.mutation(api.loans.request, { toolId, startDate: "2027-01-10", endDate: "2027-01-12" });
        const all = await A.as.query(api.admin.allLoans, PAGE);
        expect(all.page).toHaveLength(1);
    });
});

// ─────────────────────────────────────────────
// H. Cancel request (borrower)
// ─────────────────────────────────────────────
describe("loans: cancel", () => {
    async function pendingLoan() {
        const ctx = await setup();
        const toolId = await ctx.A.as.mutation(api.tools.create, drill);
        const loanId = await ctx.B.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        return { ...ctx, toolId, loanId };
    }

    test("#38 borrower can cancel own pending request", async () => {
        const { t, B, loanId } = await pendingLoan();
        await B.as.mutation(api.loans.cancel, { loanId });
        const loan = await t.run((ctx) => ctx.db.get(loanId));
        expect(loan?.status).toBe("cancelled");
        expect(loan?.cancelledAt).toBeDefined();
    });

    test("#39 lender and admin cannot cancel someone else's request", async () => {
        const { A, C, loanId } = await pendingLoan();
        await expectCode(A.as.mutation(api.loans.cancel, { loanId }), "FORBIDDEN"); // lender + admin
        await expectCode(C.as.mutation(api.loans.cancel, { loanId }), "FORBIDDEN"); // stranger
    });

    test("#40 cannot cancel an approved request", async () => {
        const { A, B, loanId } = await pendingLoan();
        await A.as.mutation(api.loans.approve, { loanId });
        await expectCode(B.as.mutation(api.loans.cancel, { loanId }), "CONFLICT");
    });

    test("#41 after cancelling, the same dates can be requested again", async () => {
        const { B, toolId, loanId } = await pendingLoan();
        await B.as.mutation(api.loans.cancel, { loanId });
        const again = await B.as.mutation(api.loans.request, {
            toolId, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        expect(again).toBeTruthy();
    });
});

// ─────────────────────────────────────────────
// I. Policy matrix (the permission table itself)
// ─────────────────────────────────────────────
describe("policy matrix", () => {
    const user = (id: string, role: "admin" | "user") =>
        ({ _id: id as Id<"users">, role }) as Doc<"users">;
    const admin = user("u_admin", "admin");
    const owner = user("u_owner", "user");
    const borrower = user("u_borrower", "user");
    const stranger = user("u_stranger", "user");

    const tool = { ownerId: owner._id } as Doc<"tools">;
    const loan = { lenderId: owner._id, borrowerId: borrower._id } as Doc<"loans">;

    test("#42 every rule allows exactly the right people", () => {
        const can = {
            "tool.create": [admin, owner, borrower, stranger],
            "tool.update": [owner],
            "tool.remove": [owner, admin],
            "loan.request": [admin, borrower, stranger], // everyone except the owner
            "loan.approve": [owner],
            "loan.decline": [owner],
            "loan.cancel": [borrower],
            "loan.markReturned": [owner, admin],
            "admin.viewAllLoans": [admin],
            "admin.listUsers": [admin],
            "admin.setTrustedLender": [admin],
            "admin.viewAuditLog": [admin],
        } as const;

        // Make sure the test covers every action in POLICY (no rule left untested).
        expect(Object.keys(can).sort()).toEqual(Object.keys(POLICY).sort());

        const everyone = [admin, owner, borrower, stranger];
        const resourceFor = (action: string) =>
            action.startsWith("tool.") || action === "loan.request" ? tool
                : action.startsWith("loan.") ? loan
                    : undefined;

        for (const [action, allowed] of Object.entries(can)) {
            const rule = POLICY[action as keyof typeof POLICY] as {
                allow: (u: Doc<"users">, r: unknown) => boolean;
            };
            for (const person of everyone) {
                const expected = (allowed as readonly Doc<"users">[]).includes(person);
                expect(
                    rule.allow(person, resourceFor(action)),
                    `${action} for ${person._id}`
                ).toBe(expected);
            }
        }
    });
});

// ─────────────────────────────────────────────
// J. Audit log (admin actions)
// ─────────────────────────────────────────────
describe("audit log", () => {
    const readLog = (t: Awaited<ReturnType<typeof setup>>["t"]) =>
        t.run((ctx) => ctx.db.query("auditLog").collect());

    test("#43 admin removing someone else's tool is logged", async () => {
        const { t, A, B } = await setup();
        const toolB = await B.as.mutation(api.tools.create, drill);
        await A.as.mutation(api.tools.remove, { toolId: toolB });

        const log = await readLog(t);
        expect(log).toHaveLength(1);
        expect(log[0].action).toBe("remove_tool");
        expect(log[0].actorId).toBe(A.id);
        expect(log[0].detail).toContain("Cordless Drill");
        expect(log[0].detail).toContain("bob");
    });

    test("#44 owner removing their own tool is NOT logged", async () => {
        const { t, B } = await setup();
        const toolB = await B.as.mutation(api.tools.create, drill);
        await B.as.mutation(api.tools.remove, { toolId: toolB });
        expect(await readLog(t)).toHaveLength(0);
    });

    test("#45 setting Trusted Lender is logged once (no-op changes are not)", async () => {
        const { t, A, B } = await setup();
        await A.as.mutation(api.admin.setTrustedLender, { userId: B.id, trusted: true });
        await A.as.mutation(api.admin.setTrustedLender, { userId: B.id, trusted: true }); // same value
        const log = await readLog(t);
        expect(log).toHaveLength(1);
        expect(log[0].action).toBe("set_trusted_lender");
        expect(log[0].detail).toBe("Marked bob as Trusted Lender");
    });

    test("#46 admin marking someone else's loan returned is logged", async () => {
        const { t, A, B, C } = await setup();
        const toolB = await B.as.mutation(api.tools.create, drill);
        const loanId = await C.as.mutation(api.loans.request, {
            toolId: toolB, startDate: "2027-01-10", endDate: "2027-01-12",
        });
        await B.as.mutation(api.loans.approve, { loanId });
        await A.as.mutation(api.loans.markReturned, { loanId });

        const log = await readLog(t);
        expect(log).toHaveLength(1);
        expect(log[0].action).toBe("mark_returned");
        expect(log[0].detail).toContain("on behalf of bob");
    });

    test("#47 only admins can read the audit log, and it shows names not emails", async () => {
        const { A, B } = await setup();
        await A.as.mutation(api.admin.setTrustedLender, { userId: B.id, trusted: true });

        await expectCode(B.as.query(api.admin.auditLog, PAGE), "FORBIDDEN");

        const res = await A.as.query(api.admin.auditLog, PAGE);
        expect(res.page).toHaveLength(1);
        expect(res.page[0].actorName).toBe("alice");
        expect(JSON.stringify(res.page)).not.toContain("@test.com");
    });
});