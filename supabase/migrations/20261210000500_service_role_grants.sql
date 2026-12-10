-- =============================================================================
-- Migration 5: explicit privileges for service_role
--
-- Server code (createAdminClient, secret key) runs as `service_role`. It
-- bypasses RLS, but still needs ordinary GRANTs on tables and sequences.
-- Earlier migrations relied on Supabase's platform default privileges for
-- this; some hosted projects do not have them, which shows up as
-- "permission denied for table profiles" in server actions. Grant them
-- explicitly so the schema works the same everywhere.
--
-- Functions stay as granted in migration 3: service_role only needs
-- write_audit_log, check_rate_limit and the private RLS helpers, all of which
-- are already granted there. private.rate_limits is reached only through the
-- SECURITY DEFINER function check_rate_limit, so it needs no grant.
-- =============================================================================

grant usage on schema public to service_role;

grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Tables and sequences created by later migrations get the same privileges.
alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to service_role;
