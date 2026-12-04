import Link from "next/link";

/** Maps / Action Plan / About in the top bar. */
export default function TopNav({ active, mapsHref = "/", activitiesHref = "/activities" }: {
  active: "maps" | "activities" | "about";
  mapsHref?: string;
  activitiesHref?: string;
}) {
  const items = [
    { id: "maps", label: "Maps", href: mapsHref },
    { id: "activities", label: "Action Plan", href: activitiesHref },
    { id: "about", label: "About", href: "/about" },
  ] as const;
  return (
    <nav className="mainnav" aria-label="Main">
      {items.map((it) => (
        <Link key={it.id} href={it.href} className={it.id === active ? "on" : ""} aria-current={it.id === active ? "page" : undefined}>
          {it.label}
        </Link>
      ))}
    </nav>
  );
}
