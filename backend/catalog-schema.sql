ALTER TABLE producto ADD COLUMN IF NOT EXISTS catalog_key text;
ALTER TABLE producto ADD COLUMN IF NOT EXISTS catalog_image jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS producto_catalog_key_unique ON producto (catalog_key);
