'use client';
// Phase 5 (11/2): Live Control (approved mockup scorer_live.html): who is lifting, a read-only mirror of the judge's
// clock, up next, how many are scored, this phone's role lock, and the TV board controls (036 tv_control: Sheet A
// live / Sheet B standings, venue bright / dark). The venue keys drive the TV for everyone watching; this phone keeps
// its own daylight toggle in the header.
// UI group B (11/30, part 2 S30 / S31; Kurt 11/27 decision 1): two parts. `summary` (who is lifting, the clock mirror,
// up next, scored) heads the Pit Crew tab on every phone and has no keys. `control` is the promoter's Control tab: the
// TV board first, then the phone role lock, then Publish under its own heading, away from the TV keys. The TV keys
// still apply on tap; what changed is that the screen says so. A status line reads the board's row from the server
// ("TV now: Sheet A \u00b7 Bright"), the chosen key carries a check, and a tap answers "Live on TV", "Not on the TV yet" or
// "Not sent". The sync loop queues the write and never throws (a dry run on 11/30 printed "Live on TV" on a phone in
// airplane mode), so the answer comes from reading the row back: see tvSendOutcome. While the write is still on this
// phone the tapped key stays chosen and the line keeps saying what the board really shows; a refused write puts the
// key back.
import React, { useEffect, useRef, useState } from 'react';
import type { Athlete, Division, EventDef, Result, RunOrderItem } from '@/lib/types';
import { RuledBlock } from '@/components/sheet';
import PadClock from '@/components/judge/PadClock';
import { CAP, Field, KeyGroup, Note, Sec, Val } from './parts';
import { tvControlWord, tvNowLine, tvSendOutcome, type RoleLock, type TvControl, type TvMode, type TvSendState, type TvSheet } from './scorerModel';

export type LiveSync = {
  enabled?: boolean;
  link?: { slug: string; role: string } | null;
  status?: { pending?: number } | null;
  setTv?: (row: TvControl) => Promise<unknown> | undefined;
  readTv?: () => Promise<{ sheet: TvSheet; mode: TvMode } | null>;
} | null | undefined;

export type LiveControlProps = {
  /** `summary`: the read-only block on Pit Crew. `control`: the promoter's Control tab. */
  part: 'summary' | 'control';
  currentAthlete?: Athlete | null;
  currentDivision: Division;
  currentEvent: EventDef;
  eventCount: number;
  divisionAthletes: Athlete[];
  results: Result[];
  runOrder: RunOrderItem[];
  nextRunItem?: RunOrderItem | null;
  stationLabel: string;
  subscribeClock: (fn: (ms: number) => void) => () => void;
  timerRunning: boolean;
  roleLock: RoleLock;
  lockDeviceToRole: (role: RoleLock) => void;
  sync: LiveSync;
  publishKey?: React.ReactNode;
};

const ROLE_OPTIONS = [
  { value: 'admin', label: 'Admin' },
  { value: 'judge', label: 'Lock Judge' },
  { value: 'pitcrew', label: 'Lock Pit Crew' },
  { value: 'spectator', label: 'Lock Spectator' },
] as const;

export default function LiveControl(p: LiveControlProps) {
  const { currentAthlete, currentEvent: ev, runOrder, nextRunItem, results, divisionAthletes } = p;
  const runIdx = currentAthlete ? runOrder.findIndex((it) => it.athlete.id === currentAthlete.id) : -1;
  const ids = new Set(divisionAthletes.map((a) => a.id));
  const scored = results.filter((r) => r.eventId === ev.id && ids.has(r.athleteId) && r.locked).length;

  return (
    <>
      <Sec right={<>{p.stationLabel} &middot; Ev {ev.eventNumber} of {p.eventCount}</>}>{p.part === 'control' ? 'Control' : 'Live'}</Sec>
      <RuledBlock columns="minmax(0,1fr) 118px">
        <Field wide label={runIdx >= 0 ? `Now lifting \u00b7 Run order ${runIdx + 1} of ${runOrder.length}` : 'Now lifting'}>
          <Val className="!text-[18px]">{currentAthlete ? `Lot ${currentAthlete.lotNumber} ${currentAthlete.name}` : '\u2014'}</Val>
        </Field>
        <div className="col-span-full">
          <PadClock subscribe={p.subscribeClock} running={p.timerRunning} capSeconds={ev.timeCapSeconds} locked />
        </div>
        <Field label="Up next"><Val className="!text-ink">{nextRunItem ? `Lot ${nextRunItem.athlete.lotNumber} ${nextRunItem.athlete.name}` : 'Last athlete on this station'}</Val></Field>
        <Field label="Scored this event"><Val className="!text-ink"><span className="text-pen">{scored}</span>/{divisionAthletes.length}</Val></Field>
      </RuledBlock>
      {p.part === 'control' && <ControlKeys {...p} />}
    </>
  );
}

function ControlKeys(p: LiveControlProps) {
  const linked = !!p.sync?.enabled && !!p.sync?.link;
  // `tv` is what the server last said the board shows; `want` is a tapped key still on its way there.
  const [tv, setTv] = useState<TvControl | null>(null);
  const [want, setWant] = useState<TvControl | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [tvState, setTvState] = useState<TvSendState>(linked ? 'idle' : 'offline');
  useEffect(() => {
    setTv(null); setWant(null); setReadFailed(false); tap.current += 1;
    if (!linked) { setTvState('offline'); return; }
    setTvState('idle');
    let dead = false;
    const read = p.sync?.readTv?.();
    if (!read) { setReadFailed(true); return; }
    // no row yet = the board is on its defaults (Sheet A, bright)
    read.then((row) => { if (!dead) setTv(row ? { sheet: row.sheet, mode: row.mode } : { sheet: 'a', mode: 'home' }); })
      .catch(() => { if (!dead) setReadFailed(true); });
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, p.sync?.link?.slug]);
  const pending = useRef(0); pending.current = p.sync?.status?.pending ?? 0;
  const tap = useRef(0);   // only the newest tap may settle the keys
  const confirm = async (next: TvControl, mine: number) => {
    let server: TvControl | undefined;
    try { const row = await p.sync?.readTv?.(); server = row ? { sheet: row.sheet, mode: row.mode } : { sheet: 'a', mode: 'home' }; }
    catch { server = undefined; }
    if (tap.current !== mine) return;
    if (server) { setTv(server); setReadFailed(false); }
    const outcome = tvSendOutcome(next, server, pending.current);
    setTvState(outcome);
    if (outcome !== 'queued') setWant(null);
  };
  const driveTv = async (next: TvControl) => {
    if (!linked || !p.sync?.setTv) { setTvState('offline'); return; }
    const mine = ++tap.current;
    setWant(next); setTvState('saving');
    try { await p.sync.setTv(next); } catch { /* queued either way; the read below decides what to say */ }
    await confirm(next, mine);
  };
  // still on this phone: look again every second until the board has it. A tap that lands while a sync cycle is running
  // is pushed on that cycle's next pass, so the first read can be a moment early; offline, the sync loop sends it once
  // the phone is back.
  useEffect(() => {
    if (tvState !== 'queued' || !want) return;
    const mine = tap.current;
    const id = setInterval(() => { void confirm(want, mine); }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tvState, want]);
  const shown = want ?? tv;
  const base: TvControl = shown ?? { sheet: 'a', mode: 'home' };
  const tvWord = linked ? tvControlWord(tvState) : '';

  return (
    <>
      <Sec right={p.sync?.link ? <span className="normal-case">/m/{p.sync.link.slug}</span> : 'Not linked'}>TV Board</Sec>
      <div role="status" data-testid="tv-now" className="border-2 border-rule px-2 min-h-[34px] flex items-center justify-between gap-2 text-[12px]">
        <span className="font-bold text-ink min-w-0">{tvNowLine(tv, linked, readFailed)}</span>
        {tvWord && <span className={`shrink-0 font-bold ${tvState === 'error' ? 'text-redpen' : tvState === 'sent' ? 'text-pen' : 'text-ink-muted'}`}>{tvWord}</span>}
      </div>
      <RuledBlock columns="minmax(0,1fr)">
        <Field group label="Sheet" className="!py-2">
          <KeyGroup check ariaLabel="TV sheet" disabled={!linked} value={shown?.sheet ?? null} onChange={(s) => driveTv({ ...base, sheet: s })} options={[{ value: 'a', label: 'A \u00b7 Live' }, { value: 'b', label: 'B \u00b7 Standings' }]} />
        </Field>
        <Field group label="Venue" className="!py-2" note="These keys change the TV board for everyone watching as soon as they are tapped. They do not wait for Publish. This phone keeps its own daylight toggle.">
          <KeyGroup check ariaLabel="TV venue" disabled={!linked} value={shown?.mode ?? null} onChange={(m) => driveTv({ ...base, mode: m })} options={[{ value: 'home', label: 'Bright' }, { value: 'dark', label: 'Dark' }]} />
        </Field>
      </RuledBlock>
      {!linked && <Note className={CAP}>Publish the meet or join one by code (Meet Setup, Live Sync) to drive the TV.</Note>}

      <Sec>Volunteer Phone Role Lock</Sec>
      <RuledBlock columns="minmax(0,1fr)">
        <Field group className="!py-2" note="Locks this phone to one role. Going back up to Admin needs the promoter PIN.">
          <KeyGroup ariaLabel="Volunteer Phone Role Lock" options={ROLE_OPTIONS} value={p.roleLock} onChange={(r) => { if (r !== 'admin') p.lockDeviceToRole(r); }} />
        </Field>
      </RuledBlock>

      {p.publishKey && (
        <>
          <Sec right="Meet setup, not the TV keys">Publish</Sec>
          <Note className="!mt-0">Sends this phone&rsquo;s meet setup (weights, events, roster) to the live meet. The TV keys above are already live.</Note>
          {p.publishKey}
        </>
      )}
    </>
  );
}
