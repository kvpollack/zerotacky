-- 063 (12/2, UI group E, part 2 audit S22): a record of what an admin decided in the gym claims queue.
--
-- The claims queue had no way back. Reject, Handled, Dismiss and Remove listing took a row out of the queue and the
-- page kept no trace of it; the shows queue next door keeps "Listed or hidden, last 7 days" with an undo. This file
-- gives the claims queue the same thing:
--   1. gym_claim_decisions: one row per admin action, with what the gym looked like before and every claim or report
--      the action took out of the queue (rejecting a new listing and removing a listing both close siblings).
--   2. The four admin RPCs (approve, reject, resolve report, remove gym) write that row. Their behaviour is otherwise
--      unchanged: same checks, same updates, same return types, same grants.
--   3. zt_list_gym_decisions(): the last 7 days, newest first, for the page.
--   4. zt_undo_gym_decision(id): puts the gym back to its earlier status and the closed rows back in the queue.
--      An approval is listed but cannot be undone here: the new owner has been emailed and may already have edited the
--      listing. A decision whose gym has changed since (removed afterwards, or already restored) is refused.
-- A claim that leaves the queue another way (an owner invite redeemed, 052) is not an admin decision and is not logged.
-- Safe to re-run. Same file for staging and prod; prod on Kurt's go.

create table if not exists gym_claim_decisions (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  claim_id uuid references gym_claims(id) on delete cascade,      -- null for 'remove' (it acts on the gym)
  gym_id uuid not null references gyms(id) on delete cascade,
  gym_prev_status text not null,
  gym_prev_owner uuid,
  closed_claims uuid[] not null default '{}',                     -- every gym_claims row this action took out of 'pending'
  decided_by uuid references auth.users(id) on delete set null,   -- null when run from direct SQL
  decided_at timestamptz not null default now(),
  undone_at timestamptz,
  constraint gym_claim_decisions_action_chk check (action in ('approve', 'reject', 'handled', 'dismiss', 'remove'))
);
create index if not exists gym_claim_decisions_recent_idx on gym_claim_decisions (decided_at desc);
-- No policies: the table is read and written only through the security definer functions below.
alter table gym_claim_decisions enable row level security;
revoke all on gym_claim_decisions from anon, authenticated;

-- One rule for "can this be taken back", used by the list and by the undo itself.
create or replace function zt_gym_decision_undoable(p_action text, p_prev_status text, p_gym_status text)
returns boolean language sql immutable as $$
  select case
    when p_action = 'approve' then false
    when p_action = 'remove' then p_gym_status = 'removed'
    when p_action = 'reject' and p_prev_status = 'pending' then p_gym_status = 'removed'   -- a rejected new listing went with its claim
    else p_gym_status <> 'removed'
  end
$$;
revoke all on function zt_gym_decision_undoable(text, text, text) from public, anon, authenticated;

-- ---------- the four admin actions, now logged ----------
create or replace function zt_approve_gym_claim(p_claim uuid) returns gyms
language plpgsql security definer set search_path = public as $$
declare c gym_claims%rowtype; g gyms%rowtype; v_prev gyms%rowtype; v_closed uuid[];
begin
  perform zt_require_admin();
  select * into c from gym_claims where id = p_claim;
  if not found then raise exception 'unknown claim'; end if;
  if c.kind <> 'claim' then raise exception 'not a claim (kind=%)', c.kind; end if;
  if c.user_id is null then raise exception 'claim % was filed signed-out; ask % to create an account first', p_claim, c.email; end if;
  select * into v_prev from gyms where id = c.gym_id;
  select coalesce(array_agg(x.id), '{}') into v_closed from gym_claims x
   where x.id = p_claim or (x.gym_id = c.gym_id and x.kind = 'claim' and x.status = 'pending');
  update gyms set owner_id = c.user_id, status = 'claimed' where id = c.gym_id and status <> 'removed' returning * into g;
  if not found then raise exception 'gym for claim % is missing or removed', p_claim; end if;
  update gym_claims set status = 'approved' where id = p_claim or (gym_id = c.gym_id and user_id = c.user_id and kind = 'claim' and status = 'pending');
  update gym_claims set status = 'rejected' where gym_id = c.gym_id and kind = 'claim' and status = 'pending';
  insert into gym_claim_decisions (action, claim_id, gym_id, gym_prev_status, gym_prev_owner, closed_claims, decided_by)
  values ('approve', p_claim, c.gym_id, v_prev.status, v_prev.owner_id, v_closed, auth.uid());
  return g;
end $$;
revoke all on function zt_approve_gym_claim(uuid) from public, anon;
grant execute on function zt_approve_gym_claim(uuid) to authenticated;

create or replace function zt_reject_gym_claim(p_claim uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c gym_claims%rowtype; v_prev gyms%rowtype; v_siblings uuid[]; v_removed int;
begin
  perform zt_require_admin();
  update gym_claims set status = 'rejected' where id = p_claim and status = 'pending' returning * into c;
  if not found then return; end if;
  select * into v_prev from gyms where id = c.gym_id;
  select coalesce(array_agg(x.id), '{}') into v_siblings from gym_claims x where x.gym_id = c.gym_id and x.status = 'pending';
  -- an owner-submitted listing that is rejected disappears with its claim, and so does everything else filed on it
  update gyms set status = 'removed' where id = c.gym_id and status = 'pending';
  get diagnostics v_removed = row_count;
  if v_removed > 0 then perform zt_close_gym_claims(c.gym_id); else v_siblings := '{}'; end if;
  insert into gym_claim_decisions (action, claim_id, gym_id, gym_prev_status, gym_prev_owner, closed_claims, decided_by)
  values ('reject', p_claim, c.gym_id, v_prev.status, v_prev.owner_id, array[p_claim] || v_siblings, auth.uid());
end $$;
revoke all on function zt_reject_gym_claim(uuid) from public, anon;
grant execute on function zt_reject_gym_claim(uuid) to authenticated;

-- reports: approved = handled, rejected = dismissed (same status vocabulary as claims)
create or replace function zt_resolve_gym_report(p_claim uuid, p_handled boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c gym_claims%rowtype; v_prev gyms%rowtype;
begin
  perform zt_require_admin();
  update gym_claims set status = case when p_handled then 'approved' else 'rejected' end
   where id = p_claim and kind = 'report' and status = 'pending' returning * into c;
  if not found then return; end if;
  select * into v_prev from gyms where id = c.gym_id;
  insert into gym_claim_decisions (action, claim_id, gym_id, gym_prev_status, gym_prev_owner, closed_claims, decided_by)
  values (case when p_handled then 'handled' else 'dismiss' end, p_claim, c.gym_id, v_prev.status, v_prev.owner_id, array[p_claim], auth.uid());
end $$;
revoke all on function zt_resolve_gym_report(uuid, boolean) from public, anon;
grant execute on function zt_resolve_gym_report(uuid, boolean) to authenticated;

create or replace function zt_remove_gym(p_gym uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_prev gyms%rowtype; v_closed uuid[];
begin
  perform zt_require_admin();
  select * into v_prev from gyms where id = p_gym;
  select coalesce(array_agg(x.id), '{}') into v_closed from gym_claims x where x.gym_id = p_gym and x.status = 'pending';
  update gyms set status = 'removed' where id = p_gym;
  perform zt_close_gym_claims(p_gym);
  -- removing a listing that is already removed decides nothing, so it is not logged
  if v_prev.id is not null and v_prev.status <> 'removed' then
    insert into gym_claim_decisions (action, claim_id, gym_id, gym_prev_status, gym_prev_owner, closed_claims, decided_by)
    values ('remove', null, p_gym, v_prev.status, v_prev.owner_id, v_closed, auth.uid());
  end if;
end $$;
revoke all on function zt_remove_gym(uuid) from public, anon;
grant execute on function zt_remove_gym(uuid) to authenticated;

-- ---------- the page: decided in the last 7 days, newest first ----------
drop function if exists zt_list_gym_decisions();
create function zt_list_gym_decisions() returns table (
  id uuid, action text, decided_at timestamptz, claim_id uuid, claim_kind text, claim_name text,
  gym_id uuid, gym_slug text, gym_name text, gym_city text, gym_state text, gym_status text, gym_prev_status text,
  reopens integer, can_undo boolean
) language sql stable security definer set search_path = public as $$
  select d.id, d.action, d.decided_at, d.claim_id, c.kind, c.name,
         g.id, g.slug, g.name, g.city, g.state, g.status, d.gym_prev_status,
         coalesce(array_length(d.closed_claims, 1), 0),
         zt_gym_decision_undoable(d.action, d.gym_prev_status, g.status)
  from gym_claim_decisions d
  join gyms g on g.id = d.gym_id
  left join gym_claims c on c.id = d.claim_id
  where zt_is_admin() and d.undone_at is null and d.decided_at >= now() - interval '7 days'
  order by d.decided_at desc
$$;
revoke all on function zt_list_gym_decisions() from public, anon;
grant execute on function zt_list_gym_decisions() to authenticated;

-- ---------- undo ----------
create or replace function zt_undo_gym_decision(p_decision uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d gym_claim_decisions%rowtype; v_status text;
begin
  perform zt_require_admin();
  select * into d from gym_claim_decisions where id = p_decision for update;
  if not found then raise exception 'unknown decision'; end if;
  if d.undone_at is not null then return; end if;
  if d.action = 'approve' then raise exception 'An approval cannot be undone here: the new owner has been emailed.'; end if;
  if d.decided_at < now() - interval '7 days' then raise exception 'That decision is more than 7 days old.'; end if;
  select status into v_status from gyms where id = d.gym_id for update;
  if not zt_gym_decision_undoable(d.action, d.gym_prev_status, v_status) then
    raise exception 'Cannot undo: the listing has changed since (it is now %).', v_status;
  end if;
  -- 'remove', or the rejection of a new listing: the gym goes back to what it was
  if v_status = 'removed' then
    update gyms set status = d.gym_prev_status where id = d.gym_id;
  end if;
  update gym_claims set status = 'pending' where id = any(d.closed_claims) and status <> 'pending';
  update gym_claim_decisions set undone_at = now() where id = d.id;
end $$;
revoke all on function zt_undo_gym_decision(uuid) from public, anon;
grant execute on function zt_undo_gym_decision(uuid) to authenticated;

notify pgrst, 'reload schema';
