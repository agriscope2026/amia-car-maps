import { promises as fs } from "fs";
import path from "path";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/server/auth";
import ActivitiesAdmin from "@/components/admin/ActivitiesAdmin";
import type { Gazetteer } from "@/lib/types";
import { AdminBar } from "../AdminBar";

export const dynamic = "force-dynamic";

export default async function ActivitiesAdminPage() {
  const user = await currentUser();
  if (!user) redirect("/admin/login");
  const geo = JSON.parse(await fs.readFile(path.join(process.cwd(), "public", "geo", "car.json"), "utf-8")) as Gazetteer;
  return (
    <>
      <AdminBar email={user.email} role={user.role} />
      <main className="page">
        <h1>El Niño Action Plan</h1>
        <p className="muted">
          Interventions saved here appear on the <a href="/activities">public action plan page</a> right away.
        </p>
        <ActivitiesAdmin geo={geo} />
      </main>
    </>
  );
}
