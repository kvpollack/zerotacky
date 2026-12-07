'use client';
// UI group E (12/2, part 2 audit S9): the account hub strip. Three ruled cells under the name: the membership card,
// the next meet (with entries waiting on a promoter), the gym and where its listing stands. An admin gets a fourth
// row with the three queue counts. Each cell links to the page that owns the thing. The words are built in
// lib/website/accountHub.ts; a cell whose data cannot be read says so instead of printing a guess.
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Cap, textLink } from '@/components/website/sheet';
import { getSupabase } from '@/lib/auth/supabaseBrowser';
import { todayIsoDate } from '@/lib/promoter/rules';
import { usePromoterApi } from '@/lib/promoter/usePromoterApi';
import { listMyCards } from '@/lib/website/membershipCards';
import { fetchIsAdmin, fetchMyClaims, fetchMyGyms } from '@/lib/website/myGym';
import { ADMIN_QUEUES, fetchAdminCounts, type AdminCounts } from '@/lib/website/adminCounts';
import { gymCell, meetsCell, membershipCell, type HubCell } from '@/lib/website/accountHub';

type Slot = HubCell | 'loading' | 'failed';
const TONE: Record<HubCell['tone'], string> = { ink: 'text-ink', pen: 'text-pen', red: 'text-redpen', muted: 'text-ink-muted' };
const CELL = 'flex flex-col gap-1 px-4 py-3.5 sm:px-5 sm:py-4 min-w-0';

function Cell({ label, slot, href, go }: { label: string; slot: Slot; href: string; go: string }) {
  return (
    <div data-hub-cell="" className={CELL}>
      <Cap as="h3">{label}</Cap>
      {slot === 'loading' ? (
        <p className="text-[15px] text-ink-muted">Loading…</p>
      ) : slot === 'failed' ? (
        <p className="text-[15px] text-ink-muted">Could not be read just now.</p>
      ) : (
        <>
          <p className="text-[17px] font-bold leading-snug text-ink break-words">{slot.value}</p>
          <p className={`text-[13px] leading-snug ${TONE[slot.tone]} ${slot.tone === 'pen' || slot.tone === 'red' ? 'font-bold' : ''}`}>{slot.detail}</p>
        </>
      )}
      <Link href={href} className={`${textLink} inline-flex items-center min-h-11 -mb-2 self-start text-[13px]`}>{go}</Link>
    </div>
  );
}

export default function AccountHub({ userId }: { userId: string }) {
  const api = usePromoterApi();
  const [cards, setCards] = useState<Slot>('loading');
  const [meets, setMeets] = useState<Slot>('loading');
  const [gym, setGym] = useState<Slot>('loading');
  const [admin, setAdmin] = useState<AdminCounts | null>(null);

  useEffect(() => {
    const sb = getSupabase();
    if (!sb) return;
    let live = true;
    const today = todayIsoDate();
    listMyCards(sb, userId).then((c) => { if (live) setCards(membershipCell(c, today)); }).catch(() => { if (live) setCards('failed'); });
    Promise.all([api.listMyMeets(), api.listMyAthleteMeets()]).then(([mine, entered]) => {
      if (!live) return;
      // either list alone still makes a true line; both failing is a failure
      if (mine.error && entered.error) setMeets('failed');
      else setMeets(meetsCell(mine.data ?? [], entered.data ?? [], today));
    }).catch(() => { if (live) setMeets('failed'); });
    Promise.all([fetchMyGyms(sb), fetchMyClaims(sb)]).then(([gyms, claims]) => {
      if (live) setGym(gymCell(gyms.map((g) => ({ name: g.name, status: g.status })), claims.map((c) => ({ status: c.status, gymName: c.gym?.name ?? null }))));
    }).catch(() => { if (live) setGym('failed'); });
    void fetchIsAdmin(sb).then(async (is) => {
      if (!is || !live) return;
      const counts = await fetchAdminCounts(sb);
      if (live) setAdmin(counts);
    });
    return () => { live = false; };
  }, [api, userId]);

  return (
    <section aria-labelledby="hub-heading">
      <h2 id="hub-heading" className="sr-only">Your account at a glance</h2>
      <div className="zt-block grid-cols-1 md:grid-cols-3">
        <Cell label="Membership" slot={cards} href="#cards" go="Membership cards" />
        <Cell label="My Meets" slot={meets} href="/promoter" go="Open My Meets" />
        <Cell label="My Gym" slot={gym} href="/website/account/gym" go="Open My Gym" />
        {admin && (
          <div data-hub-admin="" className="col-span-full flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2 sm:px-5">
            <Cap as="h3">Admin</Cap>
            {ADMIN_QUEUES.map((q) => (
              <Link key={q.id} href={q.href} aria-label={`${q.title}${admin[q.id] === null ? '' : `, ${admin[q.id]} waiting`}`} className={`${textLink} inline-flex items-center gap-1.5 min-h-11 text-[13px]`}>
                {q.label}
                {admin[q.id] !== null && <span className={`font-sheet no-underline ${admin[q.id] ? 'text-pen' : 'text-ink-muted'}`}>{admin[q.id]}</span>}
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
