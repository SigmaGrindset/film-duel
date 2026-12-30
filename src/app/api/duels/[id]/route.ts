import { z } from "zod";
import { deleteDuel } from "@/server/duels";
import { asOwner, badRequest } from "@/server/owner";

export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return asOwner(request, async (email) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return badRequest;
    await deleteDuel(email, id.data);
    return { status: 204 };
  });
}
