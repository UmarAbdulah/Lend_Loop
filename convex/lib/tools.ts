import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";
import { isOut, loansForTool } from "./loans";

type Ctx = QueryCtx | MutationCtx;

/** Tool + owner display name + availability, for signed-in users. No emails. */
export async function toToolCard(
    ctx: Ctx,
    tool: Doc<"tools">,
    meId: Id<"users">,
    today: string
) {
    const [owner, approved] = await Promise.all([
        ctx.db.get(tool.ownerId),
        loansForTool(ctx, tool._id, "approved"),
    ]);
    return {
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        ownerName: owner?.name ?? "Neighbor",
        ownerTrusted: owner?.trustedLender ?? false,
        isMine: tool.ownerId === meId,
        status: approved.some((l) => isOut(l, today))
            ? ("on_loan" as const)
            : ("available" as const),
        bookedRanges: approved.map((l) => ({
            startDate: l.startDate,
            endDate: l.endDate,
        })),
    };
}