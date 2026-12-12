import { beautySubFilterOptions } from "@/lib/spots/beauty-category.mjs";

type SubFilterSpot = { name?: string | null; subcategories?: readonly string[] | null };

/**
 * Beauty sub-filter row (localley-beauty-spots B5): Spa & bath / Beauty services / Cosmetics under the chip row.
 * Server HTML only: radio inputs + the `:has()` rules in globals.css hide the other cards of this page. No JS, no request.
 */
export function BeautySubFilter({ spots }: { spots: readonly SubFilterSpot[] }) {
  const options = beautySubFilterOptions(spots);
  if (options.length === 0) return null;
  return (
    <div role="radiogroup" aria-label="Beauty type" data-testid="beauty-sub-filter" className="beauty-sub mb-4 flex flex-wrap gap-2">
      <label className="beauty-sub-chip">
        <input type="radio" name="beauty-sub" value="all" defaultChecked className="sr-only" />
        All <span className="tabular-nums opacity-70">{spots.length}</span>
      </label>
      {options.map((option) => (
        <label key={option.slug} className="beauty-sub-chip">
          <input type="radio" name="beauty-sub" value={option.slug} className="sr-only" />
          {option.group} <span className="tabular-nums opacity-70">{option.count}</span>
        </label>
      ))}
    </div>
  );
}
