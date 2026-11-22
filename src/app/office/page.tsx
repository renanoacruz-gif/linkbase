import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { ensureMigrated } from "@/server/db";
import { SESSION_COOKIE, userFromToken } from "@/server/auth";
import { isCreatorEmail } from "@/server/office-access";
import OfficeApp from "./OfficeApp";

export const dynamic = "force-dynamic";

// A página só é entregue à sessão do criador. Para qualquer outra conta ela responde 404, como uma rota que não existe.
export default async function OfficePage() {
  const user = await (async () => {
    await ensureMigrated();
    return userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  })().catch(() => null);
  if (!user || !isCreatorEmail(user.email)) notFound();
  return <OfficeApp />;
}
