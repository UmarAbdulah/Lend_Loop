import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
    categoryValidator,
    conditionValidator,
    loanStatusValidator,
    roleValidator,
} from "./lib/validators";

export default defineSchema({
    users: defineTable({
        tokenIdentifier: v.string(),
        name: v.string(),
        email: v.string(),
        role: roleValidator,
        trustedLender: v.boolean(),
    }).index("by_token", ["tokenIdentifier"]),

    tools: defineTable({
        ownerId: v.id("users"),
        name: v.string(),
        category: categoryValidator,
        condition: conditionValidator,
        description: v.string(),
        removedAt: v.optional(v.number()),
    })
        .index("by_owner", ["ownerId"])
        .index("by_category", ["category"]),

    loans: defineTable({
        toolId: v.id("tools"),
        borrowerId: v.id("users"),
        lenderId: v.id("users"),
        startDate: v.string(), // "YYYY-MM-DD"
        endDate: v.string(),   // "YYYY-MM-DD"
        status: loanStatusValidator,
        decidedAt: v.optional(v.number()),
        returnedAt: v.optional(v.number()),
        cancelledAt: v.optional(v.number()),
    })
        .index("by_tool_status", ["toolId", "status"])
        .index("by_borrower", ["borrowerId"])
        .index("by_lender", ["lenderId"])
        .index("by_status_endDate", ["status", "endDate"]),

    automationEvents: defineTable({
        loanId: v.id("loans"),
        type: v.union(
            v.literal("request_notification"),
            v.literal("overdue_reminder")
        ),
        status: v.union(v.literal("sent"), v.literal("failed")),
        idempotencyKey: v.string(),
        detail: v.optional(v.string()),
    })
        .index("by_key", ["idempotencyKey"])
        .index("by_loan", ["loanId"]),

    auditLog: defineTable({
        actorId: v.id("users"),
        action: v.union(
            v.literal("remove_tool"),
            v.literal("set_trusted_lender"),
            v.literal("mark_returned")
        ),
        targetType: v.union(v.literal("tool"), v.literal("user"), v.literal("loan")),
        targetId: v.string(),
        detail: v.string(),
    }).index("by_actor", ["actorId"]),
});