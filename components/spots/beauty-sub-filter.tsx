import { beautySubFilterOptions } from "@/lib/spots/beauty-category.mjs";

type SubFilterSpot = { name?: string | null; subcategories?: readonly string[] | null };

/**
 * Beauty sub-filter row (localley-beauty-spots B5): Spa & bath / Beauty services / Cosmetics under the chip row.
 * No counts on the chips: they would count only the cards of this page, next to the list total (71 vs "All 24").
 * Server HTML only: radio inputs + the `:has()` rules in globals.css hide the other cards of this page. No JS, no request.
 */
export function BeautySubFilter({ spots }: { spots: readonly SubFilterSpot[] }) {
  const options = beautySubFilterOptions(spots);
  if (options.length === 0) return null;
  return (
    <div role="radiogroup" aria-label="Beauty type" data-testid="beauty-sub-filter" className="beauty-sub mb-4 flex flex-wrap gap-2">
      <label className="beauty-sub-chip">
        <input type="radio" name="beauty-sub" value="all" defaultChecked className="sr-only" />
        All
      </label>
      {options.map((option) => (
        <label key={option.slug} className="beauty-sub-chip">
          <input type="radio" name="beauty-sub" value={option.slug} className="sr-only" />
          {option.group}
        </label>
      ))}
    </div>
  );
}
