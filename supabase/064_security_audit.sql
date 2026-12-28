-- 064_security_audit.sql (12/28, Astra security audit Part A: Downloads/zerotacky_astra_security_2026-12-28.md)
--
-- SEC-01  Every meet started on the published admin PIN 1050. New meets take a random 6-digit PIN (column default),
--         every PIN still on 1050 is rotated (022 revokes the grants issued under it), and a trigger refuses 1050 and
--         a changed PIN that is not 4 to 6 digits. zt_publish_meet and zt_save_meet_config are the 061 bodies with
--         the '1050' fallbacks removed: a new meet published without a PIN is refused, and an existing meet keeps
--         the PIN it has. The archive-adopt path (061) draws a random 4-digit PIN and can land on 1050 once in
--         10,000; the trigger refuses it and a retry draws again.
-- SEC-02  An accepted transfer or redeemed meet invite no longer keeps the previous owner as an admin unless the new
--         owner asks for it (p_keep_previous_owner). When the previous owner leaves, the join code and admin PIN are
--         replaced, because they know both. zt_meet_members lists a meet's members; zt_remove_meet_member removes one
--         (owner, or the member leaving) and replaces the code and PIN. Changing the PIN and rotating the join code
--         are owner-only.
-- SEC-03  The PIN throttle keys on join code + client address (10 per 10 minutes) with a per-code ceiling of 30, and a
--         signed-in owner or member of the meet is not throttled, so a stranger with the code cannot lock them out.
--         The device id stays out of the key: the caller chooses it.
-- SEC-05  INSERT on meets is revoked; zt_create_meet / zt_publish_meet / zt_adopt_* are the only ways in.
-- SEC-06  (part) zt_public_meet_by_slug no longer falls back to the promoter's email local part. The meets_read
--         policy is NOT changed here: unlisted meets are read by slug for the public board, so that change needs a
--         product decision and a live test.
-- SEC-07  A promoter reads a registrant's membership cards until 7 days after the meet date.
-- SEC-08  zt_client_ip takes the address the gateway saw (cf-connecting-ip, else the LAST x-forwarded-for value).
--         Confirmed on prod 12/28: a request with a caller-supplied x-forwarded-for was counted under the caller's
--         real address, and the edge refused a caller-supplied cf-connecting-ip with 403.
-- SEC-09  Wrong join codes are counted per client address (20 misses per 10 minutes); join codes and PINs are drawn
--         from gen_random_uuid() (the server's strong random source) in place of random().
-- SEC-11  Six internal JSON / permission helpers lose EXECUTE for public, anon and authenticated.
-- SEC-12  Gym website, day-pass and intro-session links must be http(s) URLs when they are set or changed.
-- SEC-13  Gym claims and reports: per-address and per-gym limits on top of the per-email one.
-- SEC-16  meets_add_owner pins search_path; zt_require_admin skips the check only for a direct SQL session;
--         zt_rotate_join_code checks the caller before it locks the row.
-- Not here: SEC-10 (pit-crew rack heights by join code is the 025 design), SEC-04/14/15/17 (app, deps, workflow).
--
-- Same file for a test project and prod. Idempotent.
-- Verify after apply:
--   select count(*) from meets where admin_pin = '1050';                                              -- 0
--   select column_default from information_schema.columns where table_name = 'meets' and column_name = 'admin_pin';   -- zt_gen_pin()
--   select has_table_privilege('authenticated', 'meets', 'insert');                                   -- f
--   select has_function_privilege('anon', 'zt_can_invite(text, uuid)', 'execute');                    -- f
--   select proname, pronargs from pg_proc where proname in ('zt_respond_meet_transfer', 'zt_redeem_invite');   -- 3 and 2, one row each

-- ---------- random sources (SEC-01, SEC-09) ----------
-- gen_random_uuid() is core Postgres and reads the server's strong random source; hex positions 1 to 12 of a v4 uuid
-- are all random bits (the version and variant nibbles come later).
create or replace function zt_gen_pin() returns text language sql volatile as $$
  select lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
$$;
revoke all on function zt_gen_pin() from public, anon, authenticated;

create or replace function gen_join_code() returns text language sql volatile as $$
  -- 6 chars, no 0/O/1/I; one random byte per character, and 256 is a multiple of 32, so every character is equally likely
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + (('x' || substr(u.h, 2 * i - 1, 2))::bit(8)::int % 32), 1), '' order by i)
  from (select replace(gen_random_uuid()::text, '-', '') as h) u, generate_series(1, 6) i;
$$;

-- ---------- SEC-01: no shared default PIN ----------
alter table meets alter column admin_pin set default zt_gen_pin();

-- 022's trigger revokes every grant issued under the old PIN.
update meets set admin_pin = zt_gen_pin() where admin_pin = '1050';

-- Every write of meets.admin_pin passes here. zt.pin_reset is set (transaction-local) by zt_reset_meet_secrets only.
-- INSERT refuses 1050 and nothing else: zt_publish_meet upserts, so the BEFORE INSERT row of an existing meet holds
-- the PIN being kept, which may predate the 4-to-6-digit rule. A CHANGED PIN gets the full check on UPDATE.
create or replace function zt_meets_pin_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.admin_pin is not distinct from old.admin_pin then return new; end if;
    -- SEC-02: only the owner (or a ZeroTacky admin, or direct SQL) changes the PIN. An admin member's save or publish
    -- keeps the PIN the meet has, the same way 056 keeps the promoter's division format.
    if coalesce(current_setting('zt.pin_reset', true), '') <> '1'
       and auth.uid() is not null and old.owner_id is not null and auth.uid() <> old.owner_id and not zt_is_admin() then
      new.admin_pin := old.admin_pin;
      return new;
    end if;
    if new.admin_pin is null or new.admin_pin !~ '^[0-9]{4,6}$' then
      raise exception 'The admin PIN must be 4 to 6 digits. Set one in Setup, then try again.' using errcode = 'P0001';
    end if;
  end if;
  if new.admin_pin = '1050' then
    raise exception 'PIN 1050 was the starting PIN for every meet and is no longer accepted. Set a different admin PIN in Setup, then try again.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function zt_meets_pin_guard() from public, anon, authenticated;

drop trigger if exists meets_pin_guard on meets;
create trigger meets_pin_guard
  before insert or update of admin_pin on meets
  for each row execute function zt_meets_pin_guard();

-- New join code and admin PIN for a meet, used when someone who knows both leaves it. Internal.
create or replace function zt_reset_meet_secrets(p_meet_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_attempt int := 0;
begin
  perform set_config('zt.pin_reset', '1', true);
  loop
    v_attempt := v_attempt + 1;
    begin
      update meets set admin_pin = zt_gen_pin(), join_code = gen_join_code(), updated_at = now() where id = p_meet_id;
      exit;
    exception when unique_violation then
      if v_attempt >= 20 then
        perform set_config('zt.pin_reset', '', true);
        raise exception 'Could not generate a unique join code after 20 attempts.' using errcode = 'P0001';
      end if;
    end;
  end loop;
  perform set_config('zt.pin_reset', '', true);
end $$;
revoke all on function zt_reset_meet_secrets(uuid) from public, anon, authenticated;

-- ---------- SEC-01: publish and dashboard save without the shared fallback (061 bodies, PIN lines only) ----------
create or replace function zt_publish_meet(
  p_meet jsonb,
  p_divisions jsonb default '[]', p_events jsonb default '[]', p_athletes jsonb default '[]', p_results jsonb default '[]'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_code text; m meets%rowtype; v_uid uuid; v_owner uuid; v_linked_name text; v_pin text; v_cur_pin text; v_units text; v_stamp timestamptz;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'sign in to your ZeroTacky account to publish this meet' using errcode = '42501';
  end if;

  select * into m from jsonb_populate_record(null::meets, p_meet);
  -- same slug = same meet: a phone that left and re-publishes, or a second admin phone, updates in place
  v_id := coalesce((select id from meets where slug = m.slug), m.id, gen_random_uuid());

  -- Existing meet: the caller must be a member (owner/admin). 024: with the publish key gone there is no claim path for
  -- strangers; an ownerless meet goes to a remaining member or stays put.
  select owner_id into v_owner from meets where id = v_id;
  if found then
    if not exists (select 1 from meet_members where meet_id = v_id and user_id = v_uid) then
      if v_owner is null then
        raise exception 'this meet has no owner on file and your account is not one of its admins; contact ZeroTacky to recover it' using errcode = '42501';
      end if;
      raise exception 'this meet belongs to another promoter' using errcode = '42501';
    end if;
  end if;

  -- 008 (R2): an athlete on the roster through an accepted registration leaves through the registration, never
  -- through a publish that no longer lists them (a stale admin phone, or a deliberate delete on the phone).
  select r.name into v_linked_name
  from registrations r
  where r.meet_id = v_id and r.status = 'accepted' and r.athlete_id is not null
    and r.athlete_id not in (select a.id from jsonb_populate_recordset(null::athletes, coalesce(p_athletes, '[]'::jsonb)) a)
  limit 1;
  if v_linked_name is not null then
    raise exception '% is on the roster through an accepted registration. Decline or withdraw that registration in the promoter dashboard instead of deleting the athlete.',
      v_linked_name using errcode = 'P0001';
  end if;

  -- 059: units are set before the first result and never converted. A publish that would flip them on a meet with
  -- results is refused; a phone that sends none keeps the server's value.
  if m.units is not null and m.units not in ('imperial', 'metric') then
    raise exception 'Units must be imperial or metric.' using errcode = 'P0001';
  end if;
  -- 061 (KM-03): lock the meet row for the rest of this transaction so a unit change and a first result admitted by
  -- the results trigger (which takes `for share` on the same row) serialise instead of racing.
  select units into v_units from meets where id = v_id for update;
  -- 061 (KM-02): a phone that says which setup stamp it last applied is refused when the server has moved on, so an admin
  -- phone holding stale units cannot overwrite the dashboard's newer choice. A phone that sends no stamp is trusted as before.
  if m.updated_at is not null and v_units is not null
     and exists (select 1 from meets x where x.id = v_id and x.updated_at <> m.updated_at) then
    raise exception 'STALE_CONFIG: the meet setup changed elsewhere since this phone last synced. Sync, review the setup, then publish again.' using errcode = 'P0001';
  end if;
  if v_units is not null and m.units is not null and m.units <> v_units
     and exists (select 1 from results r where r.meet_id = v_id) then
    raise exception 'This meet has results in %; units cannot change now.', case when v_units = 'metric' then 'kilograms and meters' else 'pounds and feet' end using errcode = 'P0001';
  end if;

  -- 010: the phone publishes is_demo from the preset flag. A new meet takes it as sent; an existing meet can be flipped
  -- demo -> real by any publisher (the promoter toggling "this is a real meet" on the phone) but never real -> demo,
  -- so a stale device still carrying the preset flag cannot pull a live meet off /shows or put DEMO on its scoreboard.
  -- G2-H1 (Astra gate 2): the PIN decision is made here, on the nullable input, not in the ON CONFLICT clause. There
  -- `excluded.admin_pin` is the VALUES expression, which had already been defaulted to '1050', so a null from a
  -- joined phone reset the real PIN to 1050 (reproduced live by Astra). New row: the payload PIN (064: a new meet without one is refused). Existing
  -- row: payload PIN when present, else the server's.
  v_pin := nullif(trim(m.admin_pin), '');
  -- 064 (SEC-01): no shared fallback PIN. The row is locked above, so v_cur_pin is the PIN this publish would keep.
  select admin_pin into v_cur_pin from meets where id = v_id;
  if v_pin is null and v_cur_pin is null then
    raise exception 'Set an admin PIN (4 to 6 digits) in Setup before publishing this meet.' using errcode = 'P0001';
  end if;
  if v_pin is not null and v_pin !~ '^[0-9]{4,6}$' then
    raise exception 'The admin PIN must be 4 to 6 digits. Set one in Setup, then try again.' using errcode = 'P0001';
  end if;
  insert into meets (id, slug, name, date, owner_id, admin_pin, run_order_method, tiebreaker_rule,
                     available_plates, collar_weight_per_pair, stations, is_demo, division_format, units)
  values (v_id, m.slug, m.name, m.date, v_uid, coalesce(v_pin, v_cur_pin),   -- the BEFORE INSERT guard sees this value even when the row exists
          coalesce(m.run_order_method, 'reverse_overall'), coalesce(m.tiebreaker_rule, 'lookback'),
          coalesce(m.available_plates, case when coalesce(m.units, 'imperial') = 'metric' then '{25,20,15,10,5,2.5,1.25}'::numeric[] else '{100,55,45,35,25,15,10,5,2.5}'::numeric[] end),   -- 061 (KM-08): default inventory follows the unit
          coalesce(m.collar_weight_per_pair, 0),
          coalesce(m.stations, '[{"id":"A","label":"Station 1"},{"id":"B","label":"Station 2"}]'), coalesce(m.is_demo, false), m.division_format,
          coalesce(m.units, 'imperial'))
  on conflict (id) do update set
    slug = excluded.slug, name = excluded.name, date = excluded.date,
    admin_pin = coalesce(v_pin, meets.admin_pin),   -- 008 (R1, G2-H1): null keeps the server's PIN
    run_order_method = excluded.run_order_method, tiebreaker_rule = excluded.tiebreaker_rule,
    available_plates = excluded.available_plates, collar_weight_per_pair = excluded.collar_weight_per_pair,
    stations = excluded.stations,
    division_format = coalesce(meets.division_format, excluded.division_format),   -- 056 (Astra GP-01): once the promoter has chosen, the phone cannot change it; a never-chosen meet takes the phone's value
    is_demo = (meets.is_demo and excluded.is_demo),   -- 010: a real meet stays real; only a demo can be re-published as demo
    units = coalesce(m.units, meets.units, 'imperial'),   -- 059: a phone that sends none keeps the server's units
    updated_at = now(),
    owner_id = coalesce(meets.owner_id, excluded.owner_id)
  returning id, join_code, updated_at into v_id, v_code, v_stamp;
  -- 006 (Astra A1/A2), 024: membership is written only when this call made the caller the owner (new meet, or a
  -- remaining member taking over an ownerless meet). A member publishing an owned meet gains nothing.
  if v_uid is not null and (select owner_id from meets where id = v_id) = v_uid then
    insert into meet_members (meet_id, user_id, role) values (v_id, v_uid, 'owner') on conflict do nothing;
  end if;

  insert into divisions (id, meet_id, name, flight, sort_order, weight_cap_kg, team_size)
  select d.id, v_id, d.name, coalesce(d.flight, 'A'), coalesce(d.sort_order, 0), d.weight_cap_kg, coalesce(d.team_size, 1)
  from jsonb_populate_recordset(null::divisions, p_divisions) d
  on conflict (meet_id, id) do update set name = excluded.name, flight = excluded.flight, sort_order = excluded.sort_order,
    weight_cap_kg = coalesce(divisions.weight_cap_kg, excluded.weight_cap_kg),   -- 056 (Astra GP-03): the desk / dashboard cap wins over a stale phone; a division with no cap yet takes the phone's
    team_size = divisions.team_size;   -- 056: team size is set in the dashboard (zt_save_meet_config); the phone keeps the server's for an existing division

  insert into events (id, meet_id, event_number, name, scoring_type, time_cap_seconds, lanes, loading_points,
                      weight_entry_mode, implement_empty_weight, config)
  select e.id, v_id, e.event_number, e.name, e.scoring_type, coalesce(e.time_cap_seconds, 60), coalesce(e.lanes, 1),
         coalesce(e.loading_points, 0), coalesce(e.weight_entry_mode, 'total'), coalesce(e.implement_empty_weight, 0),
         coalesce(e.config, '{}')
  from jsonb_populate_recordset(null::events, p_events) e
  on conflict (meet_id, id) do update set
    event_number = excluded.event_number, name = excluded.name, scoring_type = excluded.scoring_type,
    time_cap_seconds = excluded.time_cap_seconds, lanes = excluded.lanes, loading_points = excluded.loading_points,
    weight_entry_mode = excluded.weight_entry_mode, implement_empty_weight = excluded.implement_empty_weight,
    config = excluded.config;

  insert into athletes (id, meet_id, division_id, name, bodyweight, lot_number, status, rack_heights)
  select a.id, v_id, a.division_id, a.name, a.bodyweight, coalesce(a.lot_number, 0), coalesce(a.status, 'active'),
         coalesce(a.rack_heights, '{}')
  from jsonb_populate_recordset(null::athletes, p_athletes) a
  on conflict (meet_id, id) do update set
    division_id = excluded.division_id, name = excluded.name, bodyweight = excluded.bodyweight,
    lot_number = excluded.lot_number, status = excluded.status, rack_heights = excluded.rack_heights;

  -- stale children (removed on the admin phone) go away; 004 refuses scored rows, the R2 check above refused
  -- accepted registrants before anything was written
  delete from athletes  where meet_id = v_id and id not in (select id from jsonb_populate_recordset(null::athletes,  p_athletes));
  delete from events    where meet_id = v_id and id not in (select id from jsonb_populate_recordset(null::events,    p_events));
  delete from divisions where meet_id = v_id and id not in (select id from jsonb_populate_recordset(null::divisions, p_divisions));

  insert into results (id, meet_id, event_id, athlete_id, payload, locked, updated_at, updated_by)
  select r.id, v_id, r.event_id, r.athlete_id, coalesce(r.payload, '{}'), coalesce(r.locked, false),
         coalesce(r.updated_at, now()), r.updated_by
  from jsonb_populate_recordset(null::results, p_results) r
  on conflict (meet_id, id) do update set
    payload = excluded.payload, locked = excluded.locked, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
    -- results_stamp trigger drops the update when excluded.updated_at is older, else sets server_at

  return jsonb_build_object('id', v_id, 'join_code', v_code, 'updated_at', v_stamp);   -- 061: the stamp this publish produced
end $$;

create or replace function zt_save_meet_config(
  p_meet_id uuid,
  p_meet jsonb,
  p_divisions jsonb default '[]'::jsonb,
  p_events jsonb default '[]'::jsonb,
  p_athletes jsonb default '[]'::jsonb,
  p_expected_updated_at timestamptz default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid;
  cur meets%rowtype;
  inc meets%rowtype;
  v_name text;
  v_slug text;
  v_orphan_ath_name text;
  v_orphan_ev_name text;
  v_linked_name text;
  v_roster_count int;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Sign in required to save meet changes.' using errcode = 'P0001';
  end if;

  select * into cur from meets where id = p_meet_id for update;
  if not found then
    raise exception 'No meet found with serverId "%".', p_meet_id using errcode = 'P0001';
  end if;

  if not zt_is_owner_or_member(p_meet_id) then
    raise exception 'You do not have permission to edit this meet.' using errcode = 'P0001';
  end if;

  if p_expected_updated_at is not null and cur.updated_at <> p_expected_updated_at then
    raise exception 'This meet changed since you opened it (saved %). Reload to see the latest version, then redo your edits.',
      to_char(cur.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') using errcode = 'P0001';
  end if;

  -- M9: an accepted registration's roster row is removed through the registration, not the roster
  select r.name into v_linked_name
  from registrations r
  where r.meet_id = p_meet_id and r.status = 'accepted' and r.athlete_id is not null
    and r.athlete_id not in (select id from jsonb_populate_recordset(null::athletes, coalesce(p_athletes, '[]'::jsonb)))
  limit 1;
  if v_linked_name is not null then
    raise exception '% is on the roster through an accepted registration. Decline or withdraw that registration instead of deleting the athlete.',
      v_linked_name using errcode = 'P0001';
  end if;

  -- Division (M9 gate, revised 10/17 night, Astra gate 2 G2-M1): the registration keeps the division the athlete
  -- SUBMITTED (evidence); the roster row is the division they COMPETE in. Meet day moves athletes on the floor
  -- (weigh-in) through the athletes upsert, which has no such check, so refusing the same move here only left the
  -- dashboard unable to save anything afterwards. The Registrations table shows "competing in X" when they differ.

  -- Cap (C4 gate, revised 10/17 night, G2-M1): the cap is an intake limit (zt_submit_registration, accept). A roster
  -- that is already over it (floor walk-ons) saves fine; what is refused is this save ADDING athletes beyond the cap.
  select count(*)::int into v_roster_count from jsonb_populate_recordset(null::athletes, coalesce(p_athletes, '[]'::jsonb));
  if cur.athlete_cap is not null and v_roster_count > cur.athlete_cap
     and v_roster_count > (select count(*) from athletes a where a.meet_id = p_meet_id) then
    raise exception 'The roster has % athletes but the listing cap is %. Raise the cap in Listing or remove athletes before saving.',
      v_roster_count, cur.athlete_cap using errcode = 'P0001';
  end if;

  -- 055: shrinking a division's team size under an existing team's active members would strand that team
  select format('%s has %s active members; set the team size to at least that, or ask them to leave first.', t.name, zt_team_active_count(t.id))
  into v_orphan_ev_name
  from teams t join jsonb_populate_recordset(null::divisions, coalesce(p_divisions, '[]'::jsonb)) d on d.id = t.division_id
  where t.meet_id = p_meet_id and coalesce(d.team_size, 1) < zt_team_active_count(t.id)
  limit 1;
  if v_orphan_ev_name is not null then raise exception '%', v_orphan_ev_name using errcode = 'P0001'; end if;

  select * into inc from jsonb_populate_record(null::meets, p_meet);

  -- 059: units lock once a result exists (see zt_publish_meet)
  if inc.units is not null and inc.units not in ('imperial', 'metric') then
    raise exception 'Units must be imperial or metric.' using errcode = 'P0001';
  end if;
  if inc.units is not null and inc.units <> cur.units and exists (select 1 from results r where r.meet_id = p_meet_id) then
    raise exception 'This meet has results in %; units cannot change now.', case when cur.units = 'metric' then 'kilograms and meters' else 'pounds and feet' end using errcode = 'P0001';
  end if;

  v_name := trim(coalesce(inc.name, ''));
  if v_name = '' then
    raise exception 'Meet name cannot be empty.' using errcode = 'P0001';
  end if;

  v_slug := lower(trim(coalesce(inc.slug, '')));
  if v_slug = '' then
    v_slug := regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g');
    v_slug := regexp_replace(v_slug, '^-+|-+$', '', 'g');
    if v_slug = '' then v_slug := 'meet'; end if;
  end if;

  if exists (select 1 from meets where id <> p_meet_id and lower(slug) = v_slug) then
    raise exception 'Another meet already uses the slug "%". Pick a unique slug.', v_slug using errcode = 'P0001';
  end if;

  if cur.registration_deadline is not null and inc.date is not null and inc.date < cur.registration_deadline then
    raise exception 'Meet date (%) is earlier than the registration deadline (%). Move the deadline first.',
      to_char(inc.date, 'YYYY-MM-DD'), to_char(cur.registration_deadline, 'YYYY-MM-DD') using errcode = 'P0001';
  end if;

  select coalesce(a.name, r.athlete_id), coalesce(e.name, r.event_id)
  into v_orphan_ath_name, v_orphan_ev_name
  from results r
  left join athletes a on a.meet_id = r.meet_id and a.id = r.athlete_id
  left join events e on e.meet_id = r.meet_id and e.id = r.event_id
  where r.meet_id = p_meet_id
    and (
      r.athlete_id not in (select id from jsonb_populate_recordset(null::athletes, coalesce(p_athletes, '[]'::jsonb)))
      or coalesce(a.division_id, '') not in (select id from jsonb_populate_recordset(null::divisions, coalesce(p_divisions, '[]'::jsonb)))
    )
  limit 1;
  if v_orphan_ath_name is not null then
    raise exception '% has a recorded result in "%" and cannot be removed from the roster. Mark the athlete withdrawn on meet day instead.',
      v_orphan_ath_name, v_orphan_ev_name using errcode = 'P0001';
  end if;

  select coalesce(e.name, r.event_id) into v_orphan_ev_name
  from results r
  left join events e on e.meet_id = r.meet_id and e.id = r.event_id
  where r.meet_id = p_meet_id
    and r.event_id not in (select id from jsonb_populate_recordset(null::events, coalesce(p_events, '[]'::jsonb)))
  limit 1;
  if v_orphan_ev_name is not null then
    raise exception 'Event "%" has recorded results and cannot be removed.', v_orphan_ev_name using errcode = 'P0001';
  end if;

  update meets set
    slug = v_slug,
    name = v_name,
    date = inc.date,
    admin_pin = coalesce(nullif(trim(inc.admin_pin), ''), cur.admin_pin),   -- 064 (SEC-01): no shared fallback; meets_pin_guard checks a changed PIN
    run_order_method = coalesce(inc.run_order_method, cur.run_order_method, 'reverse_overall'),
    tiebreaker_rule = coalesce(inc.tiebreaker_rule, cur.tiebreaker_rule, 'lookback'),   -- 059: fallback matches the 057 column default
    available_plates = coalesce(inc.available_plates, cur.available_plates, '{100,55,45,35,25,15,10,5,2.5}'),
    collar_weight_per_pair = coalesce(inc.collar_weight_per_pair, cur.collar_weight_per_pair, 0),
    stations = coalesce(inc.stations, cur.stations, '[{"id":"A","label":"Station 1"},{"id":"B","label":"Station 2"}]'::jsonb),
    division_format = coalesce(inc.division_format, cur.division_format),   -- 054: promoter's choice; once set it stays set
    units = coalesce(inc.units, cur.units, 'imperial'),   -- 059
    is_demo = false,
    updated_at = now()
  where id = p_meet_id;

  insert into divisions (id, meet_id, name, flight, sort_order, weight_cap_kg, team_size)
  select d.id, p_meet_id, d.name, coalesce(d.flight, 'A'), coalesce(d.sort_order, 0), d.weight_cap_kg, coalesce(d.team_size, 1)
  from jsonb_populate_recordset(null::divisions, coalesce(p_divisions, '[]'::jsonb)) d
  on conflict (meet_id, id) do update set
    name = excluded.name, flight = excluded.flight, sort_order = excluded.sort_order,
    weight_cap_kg = excluded.weight_cap_kg,   -- 054: the dashboard is authoritative for caps (null clears)
    team_size = excluded.team_size;   -- 055: the dashboard is authoritative for team size too

  insert into events (id, meet_id, event_number, name, scoring_type, time_cap_seconds, lanes, loading_points,
                      weight_entry_mode, implement_empty_weight, config)
  select e.id, p_meet_id, e.event_number, e.name, e.scoring_type, coalesce(e.time_cap_seconds, 60), coalesce(e.lanes, 1),
         coalesce(e.loading_points, 0), coalesce(e.weight_entry_mode, 'total'), coalesce(e.implement_empty_weight, 0),
         coalesce(e.config, '{}'::jsonb)
  from jsonb_populate_recordset(null::events, coalesce(p_events, '[]'::jsonb)) e
  on conflict (meet_id, id) do update set
    event_number = excluded.event_number, name = excluded.name, scoring_type = excluded.scoring_type,
    time_cap_seconds = excluded.time_cap_seconds, lanes = excluded.lanes, loading_points = excluded.loading_points,
    weight_entry_mode = excluded.weight_entry_mode, implement_empty_weight = excluded.implement_empty_weight,
    config = excluded.config;

  insert into athletes (id, meet_id, division_id, name, bodyweight, lot_number, status, rack_heights)
  select a.id, p_meet_id, a.division_id, a.name, a.bodyweight, coalesce(a.lot_number, 0), coalesce(a.status, 'active'),
         coalesce(a.rack_heights, '{}'::jsonb)
  from jsonb_populate_recordset(null::athletes, coalesce(p_athletes, '[]'::jsonb)) a
  on conflict (meet_id, id) do update set
    division_id = excluded.division_id, name = excluded.name, bodyweight = excluded.bodyweight,
    lot_number = excluded.lot_number, status = excluded.status, rack_heights = excluded.rack_heights;

  delete from athletes
  where meet_id = p_meet_id
    and id not in (select id from jsonb_populate_recordset(null::athletes, coalesce(p_athletes, '[]'::jsonb)));
  delete from events
  where meet_id = p_meet_id
    and id not in (select id from jsonb_populate_recordset(null::events, coalesce(p_events, '[]'::jsonb)));
  delete from divisions
  where meet_id = p_meet_id
    and id not in (select id from jsonb_populate_recordset(null::divisions, coalesce(p_divisions, '[]'::jsonb)));

  return jsonb_build_object('id', p_meet_id);
end $$;

-- ---------- SEC-02: the previous owner leaves unless the new owner keeps them ----------
drop function if exists zt_respond_meet_transfer(uuid, boolean);
create or replace function zt_respond_meet_transfer(p_id uuid, p_accept boolean, p_keep_previous_owner boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); t meet_transfers;
begin
  if v_uid is null then raise exception 'Sign in required.' using errcode = 'P0001'; end if;
  select * into t from meet_transfers where id = p_id and to_user = v_uid and status = 'pending' for update;
  if t.id is null then raise exception 'That transfer is no longer pending.' using errcode = 'P0001'; end if;
  if not p_accept then
    update meet_transfers set status = 'declined', decided_at = now() where id = p_id returning * into t;
    return zt_transfer_json(t);
  end if;
  if not exists (select 1 from meets where id = t.meet_id and owner_id = t.from_user) then
    update meet_transfers set status = 'cancelled', decided_at = now() where id = p_id;
    raise exception 'The sender no longer owns that meet.' using errcode = 'P0001';
  end if;
  update meets set owner_id = v_uid, updated_at = now() where id = t.meet_id;
  insert into meet_members (meet_id, user_id, role) values (t.meet_id, v_uid, 'owner') on conflict (meet_id, user_id) do update set role = 'owner';
  if coalesce(p_keep_previous_owner, false) then
    insert into meet_members (meet_id, user_id, role) values (t.meet_id, t.from_user, 'admin') on conflict (meet_id, user_id) do update set role = 'admin';
  else
    delete from meet_members where meet_id = t.meet_id and user_id = t.from_user;
    perform zt_reset_meet_secrets(t.meet_id);   -- they know the join code and the PIN
  end if;
  update meet_members set role = 'admin' where meet_id = t.meet_id and role = 'owner' and user_id <> v_uid;   -- one owner row
  update meet_transfers set status = 'accepted', decided_at = now() where id = p_id returning * into t;
  return zt_transfer_json(t);
end $$;
revoke all on function zt_respond_meet_transfer(uuid, boolean, boolean) from public, anon;
grant execute on function zt_respond_meet_transfer(uuid, boolean, boolean) to authenticated;

drop function if exists zt_redeem_invite(text);
create or replace function zt_redeem_invite(p_token text, p_keep_previous_owner boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); i invites; v_slug text; v_name text; v_prev uuid;
begin
  if v_uid is null then raise exception 'Sign in required.' using errcode = 'P0001'; end if;
  select * into i from invites where token = p_token for update;
  if i.id is null then raise exception 'That invite link is not valid.' using errcode = 'P0001'; end if;
  if i.redeemed_by = v_uid then
    return jsonb_build_object('kind', i.kind, 'targetId', i.target_id, 'target', zt_invite_target_json(i.kind, i.target_id), 'already', true);
  end if;
  if zt_invite_status(i) <> 'open' then raise exception 'That invite has %.', case zt_invite_status(i) when 'expired' then 'expired' when 'revoked' then 'been withdrawn' else 'already been used' end using errcode = 'P0001'; end if;
  if i.created_by = v_uid then raise exception 'That is your own invite. Send it to the person who should own this.' using errcode = 'P0001'; end if;

  if i.kind = 'gym' then
    update gyms set owner_id = v_uid, status = 'claimed' where id = i.target_id and status <> 'removed' returning slug, name into v_slug, v_name;
    if v_slug is null then raise exception 'That gym listing is gone.' using errcode = 'P0001'; end if;
    update gym_claims set status = 'approved' where gym_id = i.target_id and user_id = v_uid and kind = 'claim' and status = 'pending';
    update gym_claims set status = 'rejected' where gym_id = i.target_id and kind = 'claim' and status = 'pending';
    update profiles set is_gym_owner = true where id = v_uid and is_gym_owner is distinct from true;
  elsif i.kind = 'meet' then
    -- the inviter must still be in a position to hand it over: owner, or an admin (admin invites override)
    if not exists (select 1 from meets m where m.id = i.target_id and (m.owner_id = i.created_by or exists (select 1 from zt_admins z where z.user_id = i.created_by))) then
      update invites set revoked_at = now() where id = i.id;
      raise exception 'The meet changed hands before this invite was used.' using errcode = 'P0001';
    end if;
    select owner_id into v_prev from meets where id = i.target_id for update;
    update meets set owner_id = v_uid, updated_at = now() where id = i.target_id returning slug, name into v_slug, v_name;
    if v_slug is null then raise exception 'That meet is gone.' using errcode = 'P0001'; end if;
    insert into meet_members (meet_id, user_id, role) values (i.target_id, v_uid, 'owner') on conflict (meet_id, user_id) do update set role = 'owner';
    -- 064 (SEC-02): the inviter is no longer added. The previous owner stays as an admin only when the new owner says so.
    if v_prev is not null and v_prev <> v_uid then
      if coalesce(p_keep_previous_owner, false) then
        insert into meet_members (meet_id, user_id, role) values (i.target_id, v_prev, 'admin') on conflict (meet_id, user_id) do update set role = 'admin';
      else
        delete from meet_members where meet_id = i.target_id and user_id = v_prev;
        perform zt_reset_meet_secrets(i.target_id);
      end if;
    end if;
    update meet_members set role = 'admin' where meet_id = i.target_id and role = 'owner' and user_id <> v_uid;
    update meet_transfers set status = 'cancelled', decided_at = now() where meet_id = i.target_id and status = 'pending';
    update profiles set is_promoter = true where id = v_uid and is_promoter is distinct from true;
  end if;
  update invites set redeemed_by = v_uid, redeemed_at = now() where id = i.id;
  -- sibling open invites for the same target are spent too
  update invites set revoked_at = now() where kind = i.kind and target_id = i.target_id and id <> i.id and redeemed_at is null and revoked_at is null;
  return jsonb_build_object('kind', i.kind, 'targetId', i.target_id, 'target', zt_invite_target_json(i.kind, i.target_id), 'already', false);
end $$;
revoke all on function zt_redeem_invite(text, boolean) from public, anon;
grant execute on function zt_redeem_invite(text, boolean) to authenticated;

-- Who is on this meet. Owner and members only; null for anyone else.
create or replace function zt_meet_members(p_meet_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when zt_is_owner_or_member(p_meet_id) then coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', mm.user_id,
      'role', case when mm.user_id = m.owner_id then 'owner' else 'admin' end,
      'username', p.username, 'displayName', p.display_name,
      'isMe', mm.user_id = auth.uid())
      order by (mm.user_id = m.owner_id) desc, lower(coalesce(p.username, '')), mm.user_id)
    from meet_members mm join meets m on m.id = mm.meet_id left join profiles p on p.id = mm.user_id
    where mm.meet_id = p_meet_id), '[]'::jsonb)
  else null end
$$;
revoke all on function zt_meet_members(uuid) from public, anon;
grant execute on function zt_meet_members(uuid) to authenticated;

-- The owner removes a member, or a member leaves. Either way the join code and admin PIN are replaced.
create or replace function zt_remove_meet_member(p_meet_id uuid, p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_owner uuid;
begin
  if v_uid is null then raise exception 'Sign in required.' using errcode = 'P0001'; end if;
  if not zt_is_owner_or_member(p_meet_id) and not zt_is_admin() then
    raise exception 'You do not have access to this meet.' using errcode = 'P0001';
  end if;
  select owner_id into v_owner from meets where id = p_meet_id for update;
  if not found then raise exception 'You do not have access to this meet.' using errcode = 'P0001'; end if;
  if p_user_id is null or p_user_id = v_owner then
    raise exception 'The owner cannot be removed. Transfer the meet to another account instead.' using errcode = 'P0001';
  end if;
  if v_uid <> p_user_id and v_uid is distinct from v_owner and not zt_is_admin() then
    raise exception 'Only the meet owner can remove someone else.' using errcode = 'P0001';
  end if;
  delete from meet_members where meet_id = p_meet_id and user_id = p_user_id;
  if not found then raise exception 'That account is not on this meet.' using errcode = 'P0001'; end if;
  perform zt_reset_meet_secrets(p_meet_id);
  return jsonb_build_object('removed', true, 'secretsReset', true);
end $$;
revoke all on function zt_remove_meet_member(uuid, uuid) from public, anon;
grant execute on function zt_remove_meet_member(uuid, uuid) to authenticated;

-- SEC-02 / SEC-16: owner-only, and the caller is checked before the row is locked.
create or replace function zt_rotate_join_code(p_meet_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid;
  v_old_code text;
  v_new_code text;
  v_attempt int := 0;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Sign in required to rotate join code.' using errcode = 'P0001';
  end if;

  if not zt_is_admin() and not exists (
    select 1 from meets m where m.id = p_meet_id
      and (m.owner_id = v_uid or (m.owner_id is null and zt_is_member(p_meet_id)))
  ) then
    raise exception 'Only the meet owner can rotate the join code for this meet.' using errcode = 'P0001';
  end if;

  select join_code into v_old_code from meets where id = p_meet_id for update;
  if not found then
    raise exception 'No meet found with serverId "%".', p_meet_id using errcode = 'P0001';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_new_code := gen_join_code();
    if v_new_code <> coalesce(v_old_code, '') then
      begin
        update meets set join_code = v_new_code, updated_at = now() where id = p_meet_id;
        exit;
      exception when unique_violation then
        if v_attempt >= 20 then
          raise exception 'Could not generate a unique join code after 20 attempts.' using errcode = 'P0001';
        end if;
      end;
    end if;
    if v_attempt >= 20 then
      raise exception 'Could not generate a new join code.' using errcode = 'P0001';
    end if;
  end loop;

  return jsonb_build_object('joinCode', v_new_code);
end $$;
grant execute on function zt_rotate_join_code(uuid) to authenticated;

-- ---------- SEC-08: the address the gateway saw ----------
-- A caller can put anything at the FRONT of x-forwarded-for; each proxy appends the address it saw at the END.
-- cf-connecting-ip is set by the edge and cannot be supplied by the caller.
create or replace function zt_client_ip() returns text language plpgsql stable as $$
declare h jsonb; v text; parts text[];
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    h := null;
  end;
  if h is null then return ''; end if;
  v := trim(coalesce(h ->> 'cf-connecting-ip', ''));
  if v = '' then
    parts := string_to_array(coalesce(h ->> 'x-forwarded-for', ''), ',');
    v := trim(coalesce(parts[array_length(parts, 1)], ''));
  end if;
  return left(v, 64);
end $$;

-- ---------- rate helpers that do not raise (SEC-09) ----------
create or replace function zt_rate_over(p_bucket text, p_limit int, p_window interval) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from zt_rate_limits where bucket = p_bucket and window_start >= now() - p_window and n >= p_limit);
$$;
create or replace function zt_rate_hit(p_bucket text, p_window interval) returns void
language sql volatile security definer set search_path = public as $$
  insert into zt_rate_limits (bucket, window_start, n) values (p_bucket, now(), 1)
  on conflict (bucket) do update set
    n = case when zt_rate_limits.window_start < now() - p_window then 1 else zt_rate_limits.n + 1 end,
    window_start = case when zt_rate_limits.window_start < now() - p_window then now() else zt_rate_limits.window_start end;
$$;
revoke all on function zt_rate_over(text, int, interval) from public, anon, authenticated;
revoke all on function zt_rate_hit(text, interval) from public, anon, authenticated;

-- ---------- SEC-03: PIN throttle per code + address; signed-in members are not throttled ----------
create or replace function zt_check_admin_pin(p_code text, p_pin text, p_device_id text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_pin text; v_code text; v_meet uuid; v_token text;
begin
  v_code := upper(trim(coalesce(p_code, '')));
  if v_code = '' or p_pin is null then return null; end if;
  select id, admin_pin into v_meet, v_pin from meets where join_code = v_code limit 1;
  -- An unknown code is throttled like a real one, so the answer does not say which it is.
  if v_meet is null or not zt_is_owner_or_member(v_meet) then
    perform zt_rate_check('pin:' || v_code || ':' || zt_client_ip(), 10, interval '10 minutes');
    perform zt_rate_check('pinall:' || v_code, 30, interval '10 minutes');   -- ceiling across addresses
  end if;
  if v_meet is null or v_pin is null or v_pin <> trim(p_pin) then return null; end if;
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into meet_grants (token, meet_id, device_id, join_code) values (v_token, v_meet, left(coalesce(p_device_id, ''), 80), v_code);
  return v_token;
end $$;
grant execute on function zt_check_admin_pin(text, text, text) to anon, authenticated;

-- ---------- SEC-09: wrong join codes are counted per address ----------
-- Canary rule (047): every meets column outside the public column grant (except join_code, which the caller just proved
-- they hold) is nulled here. test/join_code_privacy.test.mjs recomputes that set from the migrations.
create or replace function zt_meet_by_join_code(p_code text) returns meets language plpgsql volatile security definer set search_path = public as $$
declare r meets%rowtype; v_ip text;
begin
  v_ip := zt_client_ip();
  if v_ip <> '' and zt_rate_over('codemiss:' || v_ip, 20, interval '10 minutes') then
    raise exception 'Too many attempts from this device. Wait a few minutes and try again.' using errcode = 'P0001';
  end if;
  select * into r from meets where join_code = upper(trim(p_code)) limit 1;
  if not found then
    if v_ip <> '' then perform zt_rate_hit('codemiss:' || v_ip, interval '10 minutes'); end if;
    return null;
  end if;
  r.admin_pin := null;          -- a volunteer code is not admin authority; see zt_check_admin_pin
  r.staff := null;              -- 046: judges' contacts are the promoter's alone (MD-01)
  r.owner_id := null;           -- the promoter's auth uid is not the volunteers' business either
  r.auto_accept := null;        -- promoter-only settings (032 / 042); harmless but outside the public grant
  r.reminders_enabled := null;
  return r;
end $$;
grant execute on function zt_meet_by_join_code(text) to anon, authenticated;

-- ---------- SEC-05: meets are created through the RPCs only ----------
revoke insert, delete, truncate on meets from anon, authenticated;
drop policy if exists meets_insert on meets;

-- ---------- SEC-06 (part): the promoter's name never comes from the email ----------
create or replace function zt_public_meet_by_slug(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_clean text;
  m meets%rowtype;
  v_promoter_name text;
  v_divisions jsonb;
  v_events jsonb;
  v_accepted_count int;
begin
  v_clean := lower(trim(coalesce(p_slug, '')));
  if v_clean = '' then
    return null;
  end if;

  select * into m from meets where lower(slug) = v_clean and is_demo = false limit 1;
  if not found then
    return null;
  end if;

  if m.owner_id is not null then
    select coalesce(nullif(trim(p.display_name), ''), nullif(trim(p.username), ''))   -- 064 (SEC-06): never the email
    into v_promoter_name
    from profiles p where p.id = m.owner_id;
  end if;
  v_promoter_name := coalesce(nullif(trim(v_promoter_name), ''), 'Promoter');

  select coalesce(jsonb_agg(row_to_json(d)::jsonb order by d.sort_order asc), '[]'::jsonb)
  into v_divisions
  from divisions d where d.meet_id = m.id;

  select coalesce(jsonb_agg(row_to_json(e)::jsonb order by e.event_number asc), '[]'::jsonb)
  into v_events
  from events e where e.meet_id = m.id;

  select count(*)::int into v_accepted_count from athletes a where a.meet_id = m.id;

  return jsonb_build_object(
    'meet', jsonb_build_object(
      'id', m.id,
      'slug', m.slug,
      'name', m.name,
      'date', m.date,
      'run_order_method', m.run_order_method,
      'tiebreaker_rule', m.tiebreaker_rule,
      'available_plates', m.available_plates,
      'collar_weight_per_pair', m.collar_weight_per_pair,
      'stations', m.stations,
      'is_demo', m.is_demo,
      'competition_status', m.competition_status,
      'registration_status', m.registration_status,
      'results_status', m.results_status,
      'is_public_listed', m.is_public_listed,
      'venue', m.venue,
      'federation', m.federation,
      'entry_fee_display', m.entry_fee_display,
      'registration_deadline', m.registration_deadline,
      'athlete_cap', m.athlete_cap,
      'promoter_contact', m.promoter_contact,
      'division_format', m.division_format,
      'units', m.units,
      'updated_at', m.updated_at
    ),
    'promoter_display_name', v_promoter_name,
    'divisions', v_divisions,
    'events', v_events,
    'accepted_count', v_accepted_count
  );
end $$;
grant execute on function zt_public_meet_by_slug(text) to anon, authenticated;

-- ---------- SEC-07: card access ends 7 days after the meet ----------
create or replace function zt_can_view_cards(p_folder text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid;
begin
  if auth.uid() is null then return false; end if;
  begin
    v_uid := p_folder::uuid;
  exception when others then
    return false;
  end;
  if v_uid = auth.uid() then return true; end if;
  return exists (
    select 1 from registrations r join meets m on m.id = r.meet_id
    where r.user_id = v_uid and r.status not in ('withdrawn', 'declined') and zt_is_owner_or_member(r.meet_id)
      and (m.date is null or m.date >= current_date - 7)
  );
end $$;
revoke all on function zt_can_view_cards(text) from public, anon;
grant execute on function zt_can_view_cards(text) to authenticated, service_role;

create or replace function zt_registration_cards(p_meet_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in required.' using errcode = 'P0001'; end if;
  if not zt_is_owner_or_member(p_meet_id) then
    raise exception 'You do not have access to this meet.' using errcode = 'P0001';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'registration_id', r.id,
      'id', c.id,
      'federation', c.federation,
      'federation_other', c.federation_other,
      'member_number', c.member_number,
      'expires_on', c.expires_on,
      'image_path', c.image_path
    ) order by r.id, c.expires_on desc)
    from registrations r
    join meets m on m.id = r.meet_id
    join membership_cards c on c.user_id = r.user_id
    where r.meet_id = p_meet_id and r.status not in ('withdrawn', 'declined')
      and (m.date is null or m.date >= current_date - 7)   -- 064 (SEC-07): same window as the images
  ), '[]'::jsonb);
end $$;

-- ---------- SEC-11: internal helpers ----------
revoke all on function zt_team_json(teams, boolean) from public, anon, authenticated;
revoke all on function zt_transfer_json(meet_transfers) from public, anon, authenticated;
revoke all on function zt_invite_json(invites) from public, anon, authenticated;
revoke all on function zt_invite_target_json(text, uuid) from public, anon, authenticated;
revoke all on function zt_archive_competitions_json(text) from public, anon, authenticated;
revoke all on function zt_can_invite(text, uuid) from public, anon, authenticated;

-- ---------- SEC-12: gym links are http(s) URLs ----------
-- A trigger on change, not a check constraint: rows imported before this rule keep saving their other columns.
create or replace function zt_gyms_url_guard() returns trigger language plpgsql as $$
declare v text; k text;
begin
  foreach k in array array['website_url', 'day_pass_url', 'intro_sessions_url'] loop
    v := to_jsonb(new) ->> k;
    if v is not null and v <> '' and (tg_op = 'INSERT' or v is distinct from (to_jsonb(old) ->> k)) then
      if char_length(v) > 300 or v !~* '^https?://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?([/?#][^[:space:]]*)?$' then
        raise exception 'Links must start with https:// or http:// and hold a web address (%).', replace(k, '_', ' ') using errcode = 'P0001';
      end if;
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists gyms_url_guard on gyms;
create trigger gyms_url_guard before insert or update on gyms for each row execute function zt_gyms_url_guard();

-- ---------- SEC-13: gym claims and reports ----------
create or replace function zt_file_gym_claim(p_gym_id uuid, p_kind text, p_name text, p_email text, p_role text, p_message text)
returns void language plpgsql security definer set search_path = public as $$
declare v_recent int; v_ip text;
begin
  if p_kind not in ('claim', 'report') then raise exception 'bad kind'; end if;
  if not exists (select 1 from gyms where id = p_gym_id and status <> 'removed') then raise exception 'unknown gym'; end if;
  -- the same email may file at most 5 claims or reports an hour; enough for a human, a wall for a script
  select count(*) into v_recent from gym_claims where lower(email) = lower(trim(p_email)) and created_at > now() - interval '1 hour';
  if v_recent >= 5 then raise exception 'too many requests from this email; try again later'; end if;
  -- 064 (SEC-13): the email is typed by the caller, so the address and the gym are limited too
  v_ip := zt_client_ip();
  if v_ip <> '' then perform zt_rate_check('claim:ip:' || v_ip, 5, interval '1 hour'); end if;
  perform zt_rate_check('claim:gym:' || p_gym_id::text, 20, interval '1 hour');
  insert into gym_claims (gym_id, kind, name, email, role, message, user_id)
  values (p_gym_id, p_kind, left(trim(p_name), 80), left(trim(p_email), 120), left(coalesce(p_role, ''), 40), left(coalesce(p_message, ''), 1000), auth.uid());
end $$;

-- ---------- SEC-16 ----------
create or replace function meets_add_owner() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is not null then
    insert into meet_members (meet_id, user_id, role) values (new.id, new.owner_id, 'owner')
    on conflict do nothing;
  end if;
  return new;
end $$;

-- No JWT claims used to mean "direct SQL" on its own. It now also has to be a database login that is not the API's.
create or replace function zt_require_admin() returns void language plpgsql stable security definer set search_path = public as $$
declare v_claims text := nullif(current_setting('request.jwt.claims', true), '');
begin
  if v_claims is null and nullif(current_setting('request.jwt.claim.role', true), '') is null
     and session_user not in ('authenticator', 'anon', 'authenticated') then return; end if;   -- direct SQL (Kurt / Slate)
  if coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), (v_claims::jsonb ->> 'role')) = 'service_role' then return; end if;
  if not zt_is_admin() then raise exception 'admin only'; end if;
end $$;
