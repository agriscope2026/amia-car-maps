import { FARM_CROPS, type Texts } from "@/lib/types";

/** Farm recommendations for rice, corn, high-value crops and livestock & poultry (10-day, seasonal and drought). */
export function FarmAdvice({ texts }: { texts: Texts }) {
  const items = FARM_CROPS.filter((c) => (texts[c.key] ?? "").trim());
  if (!items.length) return null;
  return (
    <section className="group" id="farm">
      <h2>Farm recommendations</h2>
      <ul className="farm">
        {items.map((c) => (
          <li key={c.key}>
            <strong>{c.crop}</strong>
            {texts[c.key]}
          </li>
        ))}
      </ul>
    </section>
  );
}
