-- Retain the submission kind across Redis plan loss. Existing orders still use their saved plan.
ALTER TABLE tv_video_orders
  ADD COLUMN IF NOT EXISTS modality text CHECK (modality IN ('text','audio','image','video','editor')),
  ADD COLUMN IF NOT EXISTS uncertain_since timestamptz;
