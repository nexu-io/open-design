-- A failed attempt must release every partial lock before retrying, regardless of writer order.
DO $lock$
DECLARE
  deadline timestamptz := clock_timestamp() + interval '5 seconds';
  target text;
BEGIN
  LOOP
    BEGIN
      FOREACH target IN ARRAY ARRAY['assets', 'asset_versions', 'upload_tickets', 'library_quota_ledger', 'users'] LOOP
        IF to_regclass('public.' || target) IS NOT NULL THEN
          EXECUTE format('LOCK TABLE public.%I IN SHARE ROW EXCLUSIVE MODE NOWAIT', target);
        END IF;
      END LOOP;
      FOREACH target IN ARRAY ARRAY['library_quota_reservations', 'auth_sessions', 'workspaces'] LOOP
        IF to_regclass('public.' || target) IS NOT NULL THEN
          EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE NOWAIT', target);
        END IF;
      END LOOP;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      IF clock_timestamp() >= deadline THEN RAISE; END IF;
    END;
    PERFORM pg_sleep(0.010);
  END LOOP;
END;
$lock$;
--> statement-breakpoint
-- The site and main histories used the same time for different migrations.
-- A table name alone is insufficient evidence that the old product migration ran.
DO $migration$
DECLARE
  history text[];
BEGIN
  SELECT array_agg(created_at::text || ':' || hash ORDER BY created_at)
    INTO history FROM drizzle.__drizzle_migrations
    WHERE created_at >= 1798012800000 AND created_at < 1798185600000;

  IF history = ARRAY[
    '1798012800000:d0cfa12454c182771ccd41921ecb8f507d0f4de0a7d8c1f77c99568ec15bde3a',
    '1798099200000:aef5d5c00b3ab8d2c38c3c418ef18ec44a5209ceaedff11e4d5844f58d70d808'
  ] THEN
    IF to_regclass('public.studio_products') IS NULL
       OR to_regclass('public.idx_studio_products_owner_created') IS NULL THEN
      RAISE EXCEPTION 'Incomplete legacy studio_products migration';
    END IF;
    RETURN;
  END IF;

  IF history IS DISTINCT FROM ARRAY[
    '1798012800000:d721a77c19d001bcfabed852c916bb02a556ff9bcf7e300d20138ec9c794edf3'
  ] AND history IS DISTINCT FROM ARRAY[
    '1798012800000:d721a77c19d001bcfabed852c916bb02a556ff9bcf7e300d20138ec9c794edf3',
    '1798100000000:ad575c02d7499dc3cf3e4f526ae1480d24420d053227f09fefb687d18eba4e9f'
  ] AND history IS DISTINCT FROM ARRAY[
    '1798012800000:d0cfa12454c182771ccd41921ecb8f507d0f4de0a7d8c1f77c99568ec15bde3a'
  ] AND history IS DISTINCT FROM ARRAY[
    '1798012800000:5020b652e2a9108892bd66ee9bf95414a1adef2ccd986a758b08c51dc03c7c07'
  ] THEN
    RAISE EXCEPTION 'Unknown migration history at the workspace shard and session lineage fork';
  END IF;

  CREATE TABLE "studio_products" (
    "workspace_id" uuid NOT NULL,
    "user_id" uuid NOT NULL,
    "product_id" varchar(64) NOT NULL,
    "name" varchar(200) NOT NULL,
    "url" text DEFAULT '' NOT NULL,
    "description" text DEFAULT '' NOT NULL,
    "images" jsonb NOT NULL,
    "created_at_ms" bigint NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "pk_studio_products" PRIMARY KEY("workspace_id","user_id","product_id")
  );
  ALTER TABLE "studio_products" ADD CONSTRAINT "studio_products_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "studio_products" ADD CONSTRAINT "studio_products_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "idx_studio_products_owner_created" ON "studio_products" USING btree ("workspace_id","user_id","created_at_ms");
END;
$migration$;
