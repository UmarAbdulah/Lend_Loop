import { Doc } from "../_generated/dataModel";
import { MutationCtx } from "../_generated/server";

type AuditEntry = {
    action: "remove_tool" | "set_trusted_lender" | "mark_returned";
    targetType: "tool" | "user" | "loan";
    targetId: string;
    detail: string;
};

/** Append-only audit log for admin actions. There is no update or delete. */
export async function logAdminAction(
    ctx: MutationCtx,
    actor: Doc<"users">,
    entry: AuditEntry
) {
    await ctx.db.insert("auditLog", { actorId: actor._id, ...entry });
}