-- Baseline marker for objects managed externally by Supabase Auth.
--
-- A new Supabase project is intentionally non-empty because it already owns
-- schemas such as auth. This migration contains no DDL: it is marked as
-- applied once on Supabase so Prisma can apply every infrAI-owned migration
-- that follows without treating auth.users as an unmanaged application table.
SELECT 1;
