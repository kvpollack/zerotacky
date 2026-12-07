'use client';
// UI group E (12/2, part 2 audit S21): the ink band across /website/admin/*. The three queues looked like the public
// site (one used "← Account", one an "Account / Admin" eyebrow, one neither), so it was easy to forget the page acts
// with admin power. The band says ADMIN, carries the three queues as tabs with what is waiting in each, and links
// back to the account. `refresh` changes after an action on the page, so the counts follow the queue.
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { getSupabase } from '@/lib/auth/supabaseBrowser';
import { ADMIN_QUEUES, fetchAdminCounts, type AdminCounts, type AdminQueueId } from '@/lib/website/adminCounts';

const TAB = 'inline-flex items-center gap-2 min-h-11 px-3.5 sm:px-4 text-[13px] font-bold uppercase tracking-[0.04em] no-underline outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-pen focus-visible:-outline-offset-2';

export default function AdminBand({ active, refresh = 0 }: { active: AdminQueueId; refresh?: number }) {
  const [counts, setCounts] = useState<AdminCounts | null>(null);
  useEffect(() => {
    const sb = getSupabase();
    if (!sb) return;
    let live = true;
    void fetchAdminCounts(sb).then((c) => { if (live) setCounts(c); });
    return () => { live = false; };
  }, [refresh]);
  return (
    <nav data-admin-band="" aria-label="Admin queues" className="bg-ink text-sheet flex flex-wrap items-stretch border-2 border-ink">
      <span className="inline-flex items-center min-h-11 px-3.5 sm:px-4 text-[13px] font-bold uppercase tracking-[0.12em]">Admin</span>
      {ADMIN_QUEUES.map((q) => {
        const on = q.id === active;
        const n = counts ? counts[q.id] : null;
        return (
          <Link key={q.id} href={q.href} aria-current={on ? 'page' : undefined} aria-label={`${q.title}${n === null ? '' : `, ${n} waiting`}`} className={`${TAB} ${on ? 'bg-sheet text-ink' : 'text-sheet hover:bg-sheet hover:text-ink'}`}>
            <span>{q.label}</span>
            {n !== null && <span data-admin-count="" className="font-sheet">{n}</span>}
          </Link>
        );
      })}
      <Link href="/website/account" className={`${TAB} ml-auto text-sheet hover:bg-sheet hover:text-ink`}>Account</Link>
    </nav>
  );
}
