-- The spot list of one city read the whole spots table (D1 2026-12-29/30: 1,960 runs, 5,011 rows read for 237 returned,
-- 20 ms each). With this index SQLite reads the rows of that city and the few rows without a city (address match).
-- Rollback: DROP INDEX spots_city;
CREATE INDEX IF NOT EXISTS spots_city ON spots(city);
