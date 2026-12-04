import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/server/auth";
import { listPublished, listVersions } from "@/lib/server/repo";
import { PRODUCT_TYPES, versionStatus } from "@/lib/types";
import { fmtDate } from "@/lib/format";
import { AdminBar } from "./AdminBar";
import { DeleteVersionButton, FeedButton, TcAutoSwitch, UnpublishButton } from "./actions";
import { getTcAuto } from "@/lib/server/tcAuto";

export const dynamic = "force-dynamic";

export default async function AdminHome() {
  const user = await currentUser();
  if (!user) redirect("/admin/login");
  const [versions, published, tcAuto] = await Promise.all([listVersions(), listPublished(), getTcAuto()]);
  const own = new Set(versions.map((v) => v.id));
  const demo = published.filter((p) => !own.has(p.id));
  const typeLabel = (t: string) => PRODUCT_TYPES.find((x) => x.id === t)?.label ?? t;

  return (
    <>
      <AdminBar email={user.email} role={user.role} />
      <main className="page">
        <h1>Maps</h1>
        <section>
          <h2>Published maps and drafts</h2>
          {versions.length === 0 ? (
            <p className="muted">No versions yet.</p>
          ) : (
            <table className="data">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Period</th>
                  <th>As of</th>
                  <th>Version</th>
                  <th>Status</th>
                  <th>Author</th>
                  <th>Created</th>
                  {user.role === "admin" && <th></th>}
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <Link href={`/admin/versions/${v.id}`}>{typeLabel(v.type)}</Link>
                    </td>
                    <td>{v.period?.label}</td>
                    <td>{v.issued ? fmtDate(v.issued) : ""}</td>
                    <td>v{v.version}</td>
                    <td>
                      <span className={`status ${v.status}`}>{versionStatus(v.status)}</span>
                    </td>
                    <td>{v.author}</td>
                    <td>{new Date(v.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</td>
                    {user.role === "admin" && (
                      <td>
                        {v.status === "archived" && (
                          <DeleteVersionButton id={v.id} label={`${typeLabel(v.type)} v${v.version} (unpublished)`} small />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section>
          <h2>Make a new map</h2>
          <p className="muted">Each new map starts as a draft. Check it, make the exports, then publish it.</p>
          <ul className="make">
            {PRODUCT_TYPES.filter((t) => t.id !== "tc_advisory").map((t) => (
              <li key={t.id}>
                <div>
                  <strong>{t.label}</strong>
                  {t.id === "rainfall_seasonal" && <p>PAGASA&apos;s values are read from table images, so check them before publishing.</p>}
                </div>
                <div className="row">
                  {t.id === "rainfall_dekad" && <FeedButton label="Fetch latest forecast" />}
                  {t.id === "rainfall_seasonal" && <FeedButton type="rainfall_seasonal" label="Fetch from PAGASA" />}
                  <Link className="btn secondary" href={`/admin/new/${t.id}`}>Upload data</Link>
                </div>
              </li>
            ))}
            <li>
              <div>
                <strong>Special Farm Weather Outlook and Advisory (tropical cyclone)</strong>
                <p>Made from the latest PAGASA bulletin. Check the wind signals against the bulletin before publishing.</p>
              </div>
              <FeedButton type="tc_advisory" label="Fetch latest bulletin" />
            </li>
          </ul>
        </section>

        <section>
          <h2>Automatic cyclone advisories</h2>
          <TcAutoSwitch initial={tcAuto} canEdit={user.role === "admin"} />
        </section>

        <section>
          <h2>Farm recommendations form</h2>
          <p className="muted">
            An Excel form for the banner programs to fill in: advice per weather condition, with local language translations.
          </p>
          <a className="btn secondary" href="/api/templates/recommendations">Download the form</a>
        </section>

        {demo.length > 0 && (
          <section>
            <h2>Bundled demo products</h2>
            <p className="muted small">
              Shipped with the app for local development. Publishing a newer version of the same product replaces them;
              admins can also unpublish them.
            </p>
            <table className="data">
              <tbody>
                {demo.map((p) => (
                  <tr key={p.id}>
                    <td>{typeLabel(p.type)}</td>
                    <td>{p.period.label}</td>
                    <td>{p.synthetic ? "synthetic demo data" : "sample data"}</td>
                    <td>{user.role === "admin" && <UnpublishButton id={p.id} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </main>
    </>
  );
}
