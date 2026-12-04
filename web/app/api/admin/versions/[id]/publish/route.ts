import { assertSameOrigin, errorResponse, HttpError, requireRole } from "@/lib/server/auth";
import { audit, getVersion } from "@/lib/server/repo";
import { publishDraft } from "@/lib/server/versionOps";

/** Admins publish a draft: the published version of the same product is deleted and replaced. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await assertSameOrigin();
    const user = await requireRole("admin");
    const id = (await ctx.params).id;
    const v = await getVersion(id);
    if (!v) throw new HttpError(404, "Not found");
    if (v.status !== "draft") throw new HttpError(409, "Only drafts can be published.");
    if (!v.exports?.manifest) throw new HttpError(409, "Generate the exports before publishing.");
    await publishDraft(id, user);
    await audit(user, "publish", "product_version", id, { type: v.type, version: v.version, period: v.period });
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
