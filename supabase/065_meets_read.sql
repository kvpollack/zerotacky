-- 065_meets_read.sql (12/28, security audit SEC-06: Downloads/zerotacky_astra_security_2026-12-28.md)
--
-- meets_read was `using (true)`: GET /rest/v1/meets listed every meet, with the venue street address and
-- promoter_contact of meets that are unlisted, in draft or cancelled.
--
-- A meet that is not listed is still a link the promoter hands out (the board, the registration page, the show page
-- kept for a federation, 037), so "listed only" would break those. The rule here: a row of meets is readable when
--   1. the meet is listed, or
--   2. the request names that meet's slug in the x-zt-slug header (someone holding the link), or
--   3. the request carries that meet's join code in x-zt-join (a meet-day phone), or
--   4. the caller is the meet's owner or a member.
-- A request that names nothing gets listed meets only, so the table cannot be listed or walked by id.
--
-- The app sends x-zt-slug from: the board (/m/<slug>), the show page and its share cards, the registration page,
-- an athlete's show history, scripts/dump_meet.py. A linked phone's pulls carry the join code.
-- DEPLOY ORDER: the app first, then this file. A build from before 065 sends no x-zt-slug, so against this policy
-- its board and registration page answer "not found" for a meet that is not listed.
--
-- zt_guard_results (the "has recorded results" check on deleting an athlete, event or division) read meets with the
-- caller's rights and skipped itself when it found no row. It becomes a definer function so the check does not
-- depend on what the caller may read.
--
-- NOT changed: divisions, events, athletes, results and live_state still read `using (true)` (the public board and
-- realtime depend on it). Their rows carry a meet's uuid, never its slug, address or contact.
--
-- Same file for a test project and prod. Idempotent.
-- Verify after apply:
--   select qual from pg_policies where tablename = 'meets' and policyname = 'meets_read';      -- not `true`
--   select prosecdef from pg_proc where proname = 'zt_guard_results';                           -- t
--   as anon, no headers:  select count(*) from meets where not is_public_listed;                -- 0

create or replace function zt_request_slug() returns text language sql stable as $$
  select left(coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-zt-slug', ''), 200);
$$;
grant execute on function zt_request_slug() to anon, authenticated;

-- The join-code and grant readers cast the headers setting to jsonb. An empty setting (a pooled session after a
-- request ends) made that cast raise; the meets policy now calls zt_join_code on every read, so both read an empty
-- setting as "no header". Bodies are otherwise the 001 and 011 ones.
create or replace function zt_join_code() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-zt-join', '');
$$;
create or replace function zt_grant_token() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-zt-grant', '');
$$;

drop policy if exists meets_read on meets;
create policy meets_read on meets for select using (
  is_public_listed
  or (zt_request_slug() <> '' and slug = zt_request_slug())
  or zt_has_join(id)
  or zt_is_owner_or_member(id)
);

alter function zt_guard_results() security definer;
alter function zt_guard_results() set search_path = public;
