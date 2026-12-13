-- ============================================================================
-- 0014 — dashboards: several saved reports on one page, with one filter bar.
-- ============================================================================
-- A dashboard stores only REFERENCES to saved reports plus layout: each
-- tile runs its report live, as the reader, so a dashboard can never show
-- data its reader couldn't see by opening the report itself.
--
-- WHY THE TILES ARE JSONB AND NOT A CHILD TABLE: a dashboard is saved as a
-- whole (the editor sends the full list), tiles have no identity of their
-- own, and the order is the array order. The API validates the shape (at
-- most 12 tiles, widths from a closed list, report ids as uuids); a tile
-- whose report was archived shows as such rather than breaking the page.
--
--   tiles   [{"report_id": uuid, "width": "half" | "full", "date_field": key?}]
--   filters ["seniority", "stage"]   field keys offered in the filter bar
--
-- Like saved reports: shared by everyone who can open Reports, never
-- deleted (archived instead), so no DELETE grant.

CREATE TABLE reports.dashboards (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        text NOT NULL CHECK (length(btrim(name)) > 0),
    description text NOT NULL DEFAULT '',
    tiles       jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(tiles) = 'array'),
    filters     jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(filters) = 'array'),
    created_by  text NOT NULL,
    is_archived boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch_dashboards BEFORE UPDATE ON reports.dashboards
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
GRANT SELECT, INSERT, UPDATE ON reports.dashboards TO practiceops_app;
