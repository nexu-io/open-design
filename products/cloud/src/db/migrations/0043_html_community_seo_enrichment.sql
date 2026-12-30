ALTER TABLE html_community_submissions
  ADD COLUMN IF NOT EXISTS seo_enrichment_json jsonb,
  ADD COLUMN IF NOT EXISTS i18n_json jsonb;
