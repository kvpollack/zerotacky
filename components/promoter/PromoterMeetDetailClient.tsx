'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Lock } from 'lucide-react';
import { SheetAthletes, SheetDivisions, SheetEvents, SheetMeetDetails, SheetStations, type MeetSetupSheetProps } from '@/components/scorer/MeetSetupSheet';
import { DEFAULT_THEME_ID } from '@/lib/constants';
import {
  addAthlete as mbAddAthlete,
  addDivision as mbAddDivision,
  addEvent as mbAddEvent,
  addStation as mbAddStation,
  bulkAddAthletes as mbBulkAddAthletes,
  applyRosterImport as mbApplyRosterImport,
  moveAthlete as mbMoveAthlete,
  removeAthlete as mbRemoveAthlete,
  removeDivision as mbRemoveDivision,
  removeEvent as mbRemoveEvent,
  removeStation as mbRemoveStation,
  reorderDivisions as mbReorderDivisions,
  reorderEvents as mbReorderEvents,
  moveLot as mbMoveLot,
  shuffleLots as mbShuffleLots,
  updateAthlete as mbUpdateAthlete,
  updateDivision as mbUpdateDivision,
  updateEvent as mbUpdateEvent,
  updateStation as mbUpdateStation,
  validateMeet,
} from '@/lib/meetBuilder';
import { meetStatus } from '@/lib/website/meetStatus';
import type {
  AthleteAccountLink,
  ResultClaim,
  MeetListing,
  PromoterMeetDetail,
  PromoterUser,
  RegistrationRequest,
} from '@/lib/promoter/contract';
import { isMeetStateDirty } from '@/lib/promoter/rules';
import { useUnsavedGuard } from '@/lib/promoter/unsavedGuard';
import { isLiveBackend, usePromoterApi } from '@/lib/promoter/usePromoterApi';
import { getSupabase } from '@/lib/auth/supabaseBrowser';
import TransferSection from '@/components/promoter/TransferSection';
import { describeEmailResult, requestRegistrationEmail } from '@/lib/email/client';
import type { AppState, Athlete, Division, EventDef, Meet } from '@/lib/types';
import type { DeskPatch, DeskState } from '@/lib/promoter/contract';
import type { RosterPlan } from '@/lib/roster/import';
import ListingSection from './ListingSection';
import { useAuth } from '@/lib/auth/useAuth';
import RegistrationsSection from './RegistrationsSection';
import BroadcastSection from './BroadcastSection';
import { fetchRegistrationCards, openCardInNewTab, type MembershipCard } from '@/lib/website/membershipCards';
import AthleteAccountsSection from './AthleteAccountsSection';
import MeetDaySection from './MeetDaySection';
import CheckInDeskSection from './CheckInDeskSection';
import StaffSection from './StaffSection';
import ResultsPackSection from './ResultsPackSection';
import SaveBar, { SAVE_BAR_KEY_LINE } from '@/components/website/SaveBar';
import { Key, keyClass, textLink } from '@/components/website/sheet';
import { PodiumBlocks, ResultsStats } from '@/components/website/ResultsBlocks';
import { reportHref } from '@/lib/website/meetReport';
import { dirtyBuilderTabs, savedAtLabel, unsavedLabel, type SaveHandle } from '@/lib/website/saveBar';
import { EDITOR_TABS, editorResults, showsResultsTab, tabOfBuilderSection, type EditorTabId } from '@/lib/promoter/editorResults';

// UI group E (12/2, part 2 audit S15): five tabs in the order a show is run, where there were eight. Setup stacks the
// four build sections (Meet, Divisions, Events, Stations) with a jump row; Entries holds registrations, the roster and
// the email to athletes; Meet Day opens on the check-in desk alone (S17); Results appears once the meet is completed
// or a score is in (S18). The parts of a tab that are not on screen stay mounted, so their drafts survive.
type EntriesSeg = 'registrations' | 'athletes' | 'email';
type MeetDaySeg = 'desk' | 'staff' | 'codes';
const SETUP_PARTS = [
  { id: 'meet', label: 'Meet' },
  { id: 'divisions', label: 'Divisions' },
  { id: 'events', label: 'Events' },
  { id: 'stations', label: 'Stations' },
] as const;

const SEG = 'inline-flex items-center justify-center gap-2 min-h-11 px-4 border-2 text-[12px] font-bold uppercase tracking-[0.04em] transition outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-pen focus-visible:outline-offset-2';
/** A row of keys that switches what one tab shows. */
function Segments<T extends string>({ label, value, onChange, options }: {
  label: string; value: T; onChange: (v: T) => void;
  options: ReadonlyArray<{ id: T; label: string; count?: string | number; dirty?: boolean }>;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          data-seg=""
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`${SEG} ${value === o.id ? 'bg-ink border-ink text-sheet' : 'border-rule text-ink hover:bg-ink hover:text-sheet'}`}
        >
          <span>{o.label}</span>
          {o.count !== undefined && <span className="font-sheet font-normal">{o.count}</span>}
          {o.dirty && <span data-seg-dirty="" role="img" aria-label="unsaved changes" className="inline-block w-2 h-2 bg-current shrink-0" />}
        </button>
      ))}
    </div>
  );
}

interface PromoterMeetDetailClientProps {
  serverId: string;
}

export default function PromoterMeetDetailClient({ serverId }: PromoterMeetDetailClientProps) {
  const api = usePromoterApi();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<PromoterUser | null>(null);
  const [detail, setDetail] = useState<PromoterMeetDetail | null>(null);
  const [workingState, setWorkingState] = useState<AppState | null>(null);
  const [registrations, setRegistrations] = useState<RegistrationRequest[]>([]);
  const [activeTab, setActiveTab] = useState<EditorTabId>('setup');
  const [entriesSeg, setEntriesSeg] = useState<EntriesSeg>('registrations');
  const [meetDaySeg, setMeetDaySeg] = useState<MeetDaySeg>('desk');

  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [savingState, setSavingState] = useState(false);
  // The Listing tab keeps its own draft (saved through updateListing, not saveMeetState); it reports dirtiness up
  // and hands the bar a handle. UI group D (12/2, S7): one bar saves whichever tabs are dirty, in order.
  const [listingDirty, setListingDirty] = useState(false);
  const [staffDirty, setStaffDirty] = useState(false);   // MD-06: Staff & Judges draft on the Meet Day tab
  const listingHandle = useRef<SaveHandle | null>(null);
  const staffHandle = useRef<SaveHandle | null>(null);
  // C3: every write names the revision this editor holds. A ref, because one press of Save may run three writes in a
  // row and each must name the revision the one before it returned, not the one this render closed over.
  const revRef = useRef<string | undefined>(undefined);
  // Astra M2: an open EventForm holds a draft that reaches workingState only through its own Save button, so the
  // global dirty bar and the registration guard treat it like unsaved work.
  const [eventFormOpen, setEventFormOpen] = useState(false);
  // EM-05: the owner is the only recipient of new-entry notices (zt_registration_email_payload). joinCode is owner-only.
  const auth = useAuth();
  const ownerEmailUnconfirmed = isLiveBackend() && !!auth.user && (detail?.summary.joinCode ?? null) !== null && !auth.user.email_confirmed_at;
  // 10/26 (Kurt 10/21): while that form is open, the tabs refuse to leave the tab the form is on (Setup, since group
  // E). A refused click flashes the bar and moves focus to it; the bar's Discard draft closes the form
  // (closeFormSignal) so the promoter can move on.
  const [navBlockedAt, setNavBlockedAt] = useState(0);
  const [closeFormSignal, setCloseFormSignal] = useState(0);
  const dirtyBarRef = useRef<HTMLDivElement | null>(null);
  const requestTab = useCallback((id: EditorTabId) => {
    if (eventFormOpen && id !== 'setup') {
      setNavBlockedAt(Date.now());
      dirtyBarRef.current?.focus();
      return false;
    }
    setActiveTab(id);
    return true;
  }, [eventFormOpen]);
  useEffect(() => {
    if (!navBlockedAt) return;
    const t = setTimeout(() => setNavBlockedAt(0), 2500);
    return () => clearTimeout(t);
  }, [navBlockedAt]);
  useEffect(() => { if (!eventFormOpen) setNavBlockedAt(0); }, [eventFormOpen]);
  const [athleteLinks, setAthleteLinks] = useState<AthleteAccountLink[]>([]);
  const [claims, setClaims] = useState<ResultClaim[]>([]);   // 048: athletes' claims on this meet
  // 035: membership cards of live registrants, keyed by registration id. Undefined on the mock backend (column hidden).
  const [registrationCards, setRegistrationCards] = useState<Record<string, MembershipCard[]> | undefined>(undefined);
  const loadRegistrationCards = useCallback(async () => {
    const sb = getSupabase();
    if (!isLiveBackend() || !sb) return;
    // Side panel data: a failure here must not block the meet, same as the athlete links.
    try {
      setRegistrationCards(await fetchRegistrationCards(sb, serverId));
    } catch {
      setRegistrationCards((prev) => prev ?? {});
    }
  }, [serverId]);
  const handleViewCard = useCallback(async (card: MembershipCard) => {
    const sb = getSupabase();
    if (!sb) return;
    try {
      await openCardInNewTab(sb, card.imagePath);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Could not open the card.');
    }
  }, []);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // 045 check-in desk (feature gaps #8): side data like the cards; a failure here must not block the meet.
  const [desk, setDesk] = useState<DeskState | null>(null);
  const [deskError, setDeskError] = useState<string | null>(null);
  const loadDesk = useCallback(async () => {
    const res = await api.getDesk(serverId);
    if (res.error || !res.data) setDeskError(res.error ?? 'Desk could not be loaded.');
    else { setDesk(res.data); setDeskError(null); }
  }, [api, serverId]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);

    const userRes = await api.getCurrentUser();
    if (userRes.error) {
      setLoadError(userRes.error);
      setLoading(false);
      return;
    }
    setUser(userRes.data);
    if (!userRes.data) {
      setLoading(false);
      return;
    }

    const [meetRes, regsRes, linksRes, claimsRes] = await Promise.all([
      api.getMeet(serverId),
      api.listRegistrations(serverId),
      api.listAthleteAccounts(serverId),
      api.listMeetClaims(serverId),
    ]);

    if (meetRes.error || !meetRes.data) {
      setLoadError(meetRes.error ?? `Meet "${serverId}" could not be loaded.`);
      setLoading(false);
      return;
    }
    // 023: linked accounts are a side panel; a failure there must not block the meet.
    setAthleteLinks(linksRes.data ?? []);
    setClaims(claimsRes.data ?? []);

    setDetail(meetRes.data);
    setWorkingState(JSON.parse(JSON.stringify(meetRes.data.state)));
    if (regsRes.error || !regsRes.data) {
      setLoadError(regsRes.error ?? 'Registrations could not be loaded.');
      setLoading(false);
      return;
    }
    setRegistrations(regsRes.data);
    void loadRegistrationCards();
    void loadDesk();
    setLoading(false);
  }, [api, serverId, loadRegistrationCards, loadDesk]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (detail?.summary.name) document.title = `${detail.summary.name} — Manage Meet | ZeroTacky`;
  }, [detail?.summary.name]);
  useEffect(() => { revRef.current = detail?.summary.updatedAt; }, [detail]);

  const isDirty = useMemo(() => {
    if (!detail || !workingState) return false;
    return isMeetStateDirty(detail.state, workingState);
  }, [detail, workingState]);
  // BLD-03: reload, tab close and in-app links ask before a draft is lost (the tab strip has its own guard).
  useUnsavedGuard(isDirty || listingDirty || staffDirty || eventFormOpen);

  const readiness = useMemo(() => {
    if (!workingState) return { ok: true, problems: [] };
    return validateMeet(workingState);
  }, [workingState]);

  // Pure AppState mutators matching MeetSetup.jsx / useMeetState.js
  const updateMeetConfig = (patch: Partial<Meet>) => {
    setWorkingState((prev) => (prev ? { ...prev, meet: { ...prev.meet, ...patch } } : prev));
  };

  const toggleGymPlate = (plateWeight: number) => {
    setWorkingState((prev) => {
      if (!prev) return prev;
      const exists = prev.meet.availablePlates.includes(plateWeight);
      const nextPlates = exists
        ? prev.meet.availablePlates.filter((p) => p !== plateWeight)
        : [...prev.meet.availablePlates, plateWeight].sort((a, b) => b - a);
      return { ...prev, meet: { ...prev.meet, availablePlates: nextPlates } };
    });
  };

  const addStation = (input?: { id?: string; label?: string }) =>
    setWorkingState((prev) => (prev ? mbAddStation(prev, input) : prev));
  const updateStation = (stationId: string, patch: { label?: string; eventOrder?: string[] | null }) =>
    setWorkingState((prev) => (prev ? mbUpdateStation(prev, stationId, patch) : prev));
  const removeStation = (stationId: string) =>
    setWorkingState((prev) => (prev ? mbRemoveStation(prev, stationId) : prev));

  const addDivision = (input: { id?: string; name: string; flight?: string; weightCapKg?: number | null }) =>
    setWorkingState((prev) => (prev ? mbAddDivision(prev, input) : prev));
  const updateDivision = (
    divisionId: string,
    patch: Partial<Pick<Division, 'name' | 'flight' | 'sortOrder' | 'weightCapKg' | 'teamSize'>>
  ) => setWorkingState((prev) => (prev ? mbUpdateDivision(prev, divisionId, patch) : prev));
  const removeDivision = (divisionId: string) =>
    setWorkingState((prev) => (prev ? mbRemoveDivision(prev, divisionId) : prev));
  const reorderDivisions = (orderedIds: string[]) =>
    setWorkingState((prev) => (prev ? mbReorderDivisions(prev, orderedIds) : prev));

  const addEvent = (input: Partial<EventDef> & { name: string }) =>
    setWorkingState((prev) => (prev ? mbAddEvent(prev, input) : prev));
  const updateEvent = (eventId: string, patch: Partial<EventDef>) =>
    setWorkingState((prev) => (prev ? mbUpdateEvent(prev, eventId, patch) : prev));
  const removeEvent = (eventId: string) =>
    setWorkingState((prev) => (prev ? mbRemoveEvent(prev, eventId) : prev));
  const reorderEvents = (orderedIds: string[]) =>
    setWorkingState((prev) => (prev ? mbReorderEvents(prev, orderedIds) : prev));

  const addAthlete = (input: { divisionId: string; name: string }) =>
    setWorkingState((prev) => (prev ? mbAddAthlete(prev, input) : prev));
  const bulkAddAthletes = (divisionId: string, namesText: string) =>
    setWorkingState((prev) => (prev ? mbBulkAddAthletes(prev, divisionId, namesText) : prev));
  const importRoster = (plan: RosterPlan) =>
    setWorkingState((prev) => (prev ? mbApplyRosterImport(prev, plan) : prev));
  const updateAthlete = (athleteId: string, patch: Partial<Omit<Athlete, 'id'>>) =>
    setWorkingState((prev) => (prev ? mbUpdateAthlete(prev, athleteId, patch) : prev));
  const removeAthlete = (athleteId: string) =>
    setWorkingState((prev) => (prev ? mbRemoveAthlete(prev, athleteId) : prev));
  const moveAthlete = (athleteId: string, toDivisionId: string) =>
    setWorkingState((prev) => (prev ? mbMoveAthlete(prev, athleteId, toDivisionId) : prev));
  const shuffleLots = (divisionId: string) =>
    setWorkingState((prev) => (prev ? mbShuffleLots(prev, divisionId) : prev));
  const moveLot = (divisionId: string, athleteId: string, toIndex: number) =>
    setWorkingState((prev) => (prev ? mbMoveLot(prev, divisionId, athleteId, toIndex) : prev));

  const toggleAthleteWithdrawn = (athlete: Athlete) => {
    const nextStatus = athlete.status === 'active' ? 'withdrawn' : 'active';
    setWorkingState((prev) =>
      prev
        ? {
            ...prev,
            athletes: prev.athletes.map((a) =>
              a.id === athlete.id ? { ...a, status: nextStatus } : a
            ),
          }
        : prev
    );
  };

  // The builder tabs (Meet, Divisions, Events, Stations, Athletes). Returns the error, or null when it saved.
  const saveBuilder = async (): Promise<string | null> => {
    if (!workingState) return null;
    // C3: the save names the revision this editor holds; the API refuses if someone saved in between.
    const res = await api.saveMeetState(serverId, workingState, { expectedUpdatedAt: revRef.current });
    if (res.error || !res.data) {
      // C2: the write landed and only the refresh failed. Reload so the editor shows the saved version instead of
      // offering a retry that the revision check would refuse.
      if (res.committed) await loadAll();
      return res.error ?? 'Failed to save meet configuration.';
    }
    revRef.current = res.data.summary.updatedAt;
    setDetail(res.data);
    setWorkingState(JSON.parse(JSON.stringify(res.data.state)));
    return null;
  };

  const handleDiscardChanges = () => {
    if (!detail) return;
    setWorkingState(JSON.parse(JSON.stringify(detail.state)));
    setSaveError(null);
  };

  const handleSaveListing = async (patch: Partial<MeetListing>) => {
    // C3: the Listing tab and the staff roster name the revision too, like the builder save does.
    const res = await api.updateListing(serverId, patch, { expectedUpdatedAt: revRef.current });
    if (!res.error && res.data) {
      revRef.current = res.data.updatedAt;
      setDetail((prev) => (prev ? { ...prev, summary: res.data! } : prev));
    } else if (res.committed) {
      await loadAll();
    }
    return { error: res.error };
  };

  // UI group D (12/2, S7): the one Save. Builder first, then Listing, then Staff; it stops at the first failure and
  // says which part did not save, so nothing after it is written against a revision that moved.
  const handleSaveAll = async () => {
    if (savingState) return;
    setSavingState(true);
    setSaveError(null);
    setSaveNote(null);
    let failed: string | null = null;
    let note: string | null = null;
    if (isDirty) failed = await saveBuilder();
    if (!failed && listingDirty && listingHandle.current) {
      const r = await listingHandle.current.save();
      if (r.error) failed = `Listing not saved: ${r.error}`;
      else note = isLiveBackend() ? 'Listed meets appear on Find a Show within a minute' : 'Preview data, this browser tab only';
    }
    if (!failed && staffDirty && staffHandle.current) {
      const r = await staffHandle.current.save();
      if (r.error) failed = `Staff not saved: ${r.error}`;
    }
    setSavingState(false);
    if (failed) setSaveError(failed);
    else setSaveNote(note);
  };

  const handleDiscardAll = () => {
    if (isDirty) handleDiscardChanges();
    if (listingDirty) listingHandle.current?.reset();
    if (staffDirty) staffHandle.current?.reset();
    setSaveError(null);
  };

  // Desk writes touch the roster (bodyweight, division, lot) and bump updatedAt, so reload meet + registrations after each.
  const refreshAfterDesk = async (): Promise<string | null> => {
    const [meetRes, regsRes] = await Promise.all([api.getMeet(serverId), api.listRegistrations(serverId)]);
    const problems: string[] = [];
    if (meetRes.error || !meetRes.data) problems.push(`roster refresh failed: ${meetRes.error ?? 'no data'}`);
    else { setDetail(meetRes.data); setWorkingState(JSON.parse(JSON.stringify(meetRes.data.state))); }
    if (regsRes.error || !regsRes.data) problems.push(`registrations refresh failed: ${regsRes.error ?? 'no data'}`);
    else setRegistrations(regsRes.data);
    await loadDesk();
    return problems.length ? `Saved, but ${problems.join('; ')}. Reload to see the latest.` : null;
  };
  const handleDeskAthlete = async (athleteId: string, patch: DeskPatch) => {
    if (registrationsBlockedReason) return { error: registrationsBlockedReason };
    const res = await api.updateDeskAthlete(serverId, athleteId, patch);
    if (res.error) return { error: res.error };
    const problem = await refreshAfterDesk();
    return problem ? { error: problem } : {};
  };
  const handleDeskCap = async (divisionId: string, capKg: number | null) => {
    if (registrationsBlockedReason) return { error: registrationsBlockedReason };
    const res = await api.setDivisionCap(serverId, divisionId, capKg);
    if (res.error) return { error: res.error };
    const problem = await refreshAfterDesk();
    return problem ? { error: problem } : {};
  };

  const registrationsBlockedReason = isDirty
    ? 'Save or discard your changes first. Accepting or declining reloads the roster and would overwrite unsaved edits.'
    : eventFormOpen
      ? 'An event form is open under Events on the Setup tab. Save or cancel it first; accepting or declining reloads the meet and would drop that draft.'
      : null;

  // 023: links need the saved roster ids, so the row list comes from `detail.state`, and a dirty draft blocks it.
  const handleLinkAthleteAccount = async (athleteId: string, username: string | null): Promise<{ error?: string }> => {
    if (isDirty) {
      return { error: 'Save or discard your roster changes first, then link accounts to the saved athletes.' };
    }
    const res = await api.linkAthleteAccount(serverId, athleteId, username);
    if (res.error) return { error: res.error };
    const refreshed = await api.listAthleteAccounts(serverId);
    if (refreshed.data) setAthleteLinks(refreshed.data);
    else setAthleteLinks((prev) => (res.data ? [...prev.filter((l) => l.athleteId !== athleteId), res.data] : prev.filter((l) => l.athleteId !== athleteId)));
    const c = await api.listMeetClaims(serverId);   // a link by hand settles a matching claim (048 trigger)
    if (c.data) setClaims(c.data);
    return {};
  };

  // 048: approve writes the same link as handleLinkAthleteAccount; both lists reload so they agree.
  const handleResolveClaim = async (claimId: string, approve: boolean): Promise<{ error?: string }> => {
    const res = await api.resolveClaim(claimId, approve);
    if (res.error) return { error: res.error };
    const [links, c] = await Promise.all([api.listAthleteAccounts(serverId), api.listMeetClaims(serverId)]);
    if (links.data) setAthleteLinks(links.data);
    if (c.data) setClaims(c.data);
    else if (res.data) setClaims((prev) => prev.map((x) => (x.id === claimId ? res.data as ResultClaim : x)));
    return {};
  };

  const handleSetRegistrationStatus = async (
    regId: string,
    status: RegistrationRequest['status']
  ) => {
    // M1: never replace a dirty working draft. The Registrations tab disables its buttons while dirty, this is the
    // backstop.
    if (registrationsBlockedReason) {
      return { error: registrationsBlockedReason };
    }
    const res = await api.setRegistrationStatus(regId, status);
    if (res.error) {
      return { error: res.error };
    }

    // Re-fetch meet and registrations so the roster row appears or disappears immediately. The working draft is
    // clean here (checked above), so replacing it loses nothing.
    const [meetRes, regsRes] = await Promise.all([
      api.getMeet(serverId),
      api.listRegistrations(serverId),
    ]);
    const problems: string[] = [];
    if (meetRes.error || !meetRes.data) {
      problems.push(`roster refresh failed: ${meetRes.error ?? 'no data'}`);
    } else {
      setDetail(meetRes.data);
      setWorkingState(JSON.parse(JSON.stringify(meetRes.data.state)));
    }
    if (regsRes.error || !regsRes.data) {
      problems.push(`registrations refresh failed: ${regsRes.error ?? 'no data'}`);
    } else {
      setRegistrations(regsRes.data);
      void loadRegistrationCards();
    }
    // 031: tell the athlete. Best effort; the decision is already saved, so a mail problem is a notice, not an error.
    let notice: string | null = null;
    if ((status === 'accepted' || status === 'declined') && isLiveBackend()) {
      notice = describeEmailResult(await requestRegistrationEmail(getSupabase(), regId, 'decision'), 'promoter');
    }
    if (problems.length > 0) {
      return { error: `Status changed to ${status}, but the page could not refresh (${problems.join('; ')}). Reload to see the current state.`, notice };
    }
    return { error: null, notice };
  };

  const handleDeleteMeet = async (confirmName: string | null) => {
    const res = await api.deleteMeet(serverId, confirmName ? { confirmName } : undefined);
    if (res.error || !res.data) {
      return { error: res.error ?? 'Could not delete the meet.', deleted: null };
    }
    router.push('/promoter');
    return { error: null, deleted: res.data };
  };

  // 037 retention guard (feature 1): the server stamps results_submitted_at once; the summary picks it up here.
  const handleMarkResultsSubmitted = async () => {
    const res = await api.markResultsSubmitted(serverId);
    if (res.error || !res.data) {
      return { error: res.error ?? 'Could not mark the results as submitted.', resultsSubmittedAt: null };
    }
    const at = res.data.resultsSubmittedAt;
    setDetail((prev) => (prev ? { ...prev, summary: { ...prev.summary, listing: { ...prev.summary.listing, resultsSubmittedAt: at } } } : prev));
    return { error: null, resultsSubmittedAt: at };
  };

  const handleRotateJoinCode = async () => {
    const res = await api.rotateJoinCode(serverId);
    if (res.error || !res.data) {
      return { error: res.error ?? 'Could not rotate join code.', joinCode: null };
    }
    setDetail((prev) =>
      prev
        ? {
            ...prev,
            summary: { ...prev.summary, joinCode: res.data!.joinCode },
          }
        : prev
    );
    return { error: null, joinCode: res.data.joinCode };
  };

  if (loading) {
    return (
      <div className="bg-zt-surface border border-zt-border rounded-2xl p-8 text-center text-sm font-bold text-zt-muted">
        Loading meet workspace…
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="bg-zt-surface border border-zt-border rounded-2xl p-6 space-y-4">
        <div
          role="alert"
          className="p-4 rounded-xl bg-zt-danger/15 border border-zt-danger text-zt-danger-text text-xs font-bold flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
        <Link
          href="/promoter"
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zt-primary text-zt-on-primary font-black text-xs uppercase"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to My Meets
        </Link>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-xl mx-auto my-8 bg-zt-surface border-2 border-zt-border rounded-2xl p-6 text-center space-y-4">
        <Lock className="w-8 h-8 text-zt-primary mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-black text-zt-text">Sign-in is required</h1>
        <p className="text-xs text-zt-text-2">
          Sign in on your <Link href="/website/account" className="text-zt-primary font-bold underline">account page</Link> to manage this meet.
        </p>
        <Link
          href="/website/account"
          className="inline-block px-5 py-2.5 rounded-xl bg-zt-primary text-zt-on-primary font-black text-xs uppercase"
        >
          Go to Account
        </Link>
      </div>
    );
  }

  if (!detail || !workingState) {
    return (
      <div className="bg-zt-surface border border-zt-border rounded-2xl p-6 space-y-4">
        <div
          role="alert"
          className="p-4 rounded-xl bg-zt-danger/15 border border-zt-danger text-zt-danger-text text-xs font-bold flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          <span>Meet not found.</span>
        </div>
        <Link
          href="/promoter"
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zt-primary text-zt-on-primary font-black text-xs uppercase"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to My Meets
        </Link>
      </div>
    );
  }

  const { summary } = detail;
  // Meet-editor swap (11/3): the scorer's sheet sections render the five build tabs. Scorer-only props are inert here
  // (host='promoter' hides their controls); the working-state hooks above are the same reducers the old sections used.
  const noop = () => {};
  const sheetProps: MeetSetupSheetProps = {
    host: 'promoter',
    slugLocked: !!detail.summary.listing.resultsSubmittedAt,
    state: workingState,
    meet: workingState.meet,
    divisions: workingState.divisions,
    events: workingState.events,
    athletes: workingState.athletes,
    results: workingState.results,
    themeId: DEFAULT_THEME_ID,
    selectTheme: noop,
    updateMeetConfig,
    toggleGymPlate,
    addStation,
    updateStation,
    removeStation,
    addDivision,
    updateDivision,
    removeDivision,
    reorderDivisions,
    addEvent: (payload) => addEvent(payload as Partial<EventDef> & { name: string }),
    updateEvent: (id, patch) => updateEvent(id, patch as Partial<EventDef>),
    removeEvent,
    reorderEvents,
    addAthlete,
    bulkAddAthletes,
    importRoster,
    updateAthlete,
    removeAthlete,
    moveAthlete,
    shuffleLots,
    moveLot,
    toggleAthleteWithdrawn,
    createNewBlankMeet: noop,
    pendingPresetId: null,
    setPendingPresetId: noop,
    requestMeetPreset: noop,
    loadMeetPreset: noop,
    clearResults: noop,
    resetConfirmOpen: false,
    setResetConfirmOpen: noop,
    sync: null,
    section: 'meet',
    setSection: noop,
    onEditingChange: setEventFormOpen,
    closeFormSignal,
    // group E (S15): no step numbers; each section is a sub-heading inside its tab
    sectionNumbers: { meet: null, divisions: null, events: null, stations: null, athletes: null },
  };
  // UI group C (12/1, S13): the one status function, the same words as the dashboard row and the public pages.
  const status = meetStatus({
    date: summary.date,
    competitionStatus: summary.listing.competitionStatus,
    registrationStatus: summary.listing.registrationStatus,
    resultsStatus: summary.listing.resultsStatus,
    registrationDeadline: summary.listing.registrationDeadline,
    athleteCap: summary.listing.athleteCap,
    rosterCount: summary.athleteCount,
  });
  const pendingRegCount = registrations.filter((r) => r.status === 'pending').length;

  // Build order inside the tabs (Kurt 10/21, shipped 10/26) is unchanged: divisions before events (weights are per
  // division), events before stations (each station orders the events), listing before entries (entries open from
  // Listing), registrations before the roster (accepted entries land on it).
  const hasResultsTab = showsResultsTab(summary.listing, workingState.results.length);
  const tabBadge: Partial<Record<EditorTabId, string | number>> = {
    entries: pendingRegCount > 0 ? `${pendingRegCount} pending` : workingState.athletes.length,
  };
  const tabs: Array<{ id: EditorTabId; number: number; label: string; badge?: string | number }> = EDITOR_TABS
    .filter((t) => t.id !== 'results' || hasResultsTab)
    .map((t, i) => ({ ...t, number: i + 1, badge: tabBadge[t.id] }));
  const tabNo = (id: EditorTabId) => tabs.find((t) => t.id === id)?.number ?? 0;
  // the Results tab can leave (the meet is set back from completed with no score in): fall back to Setup
  const shownTab: EditorTabId = tabs.some((t) => t.id === activeTab) ? activeTab : 'setup';

  // UI group D (12/2, S7): a mark on every tab that holds unsaved work, and the names of what is unsaved in the bar.
  // Group E: the bar still names the section (Divisions, Athletes, Staff), which says more than the tab would.
  const builderDirty = isDirty ? dirtyBuilderTabs(detail.state, workingState) : [];
  const dirtySections = new Set<string>(isDirty && builderDirty.length === 0 ? ['meet'] : builderDirty);
  const dirtyTabIds = new Set<EditorTabId>([...dirtySections].map((s) => tabOfBuilderSection(s as Parameters<typeof tabOfBuilderSection>[0])));
  if (listingDirty) dirtyTabIds.add('listing');
  if (staffDirty) dirtyTabIds.add('meetday');
  if (eventFormOpen) dirtyTabIds.add('setup');
  const anyDirty = isDirty || listingDirty || staffDirty;
  const BUILDER_LABEL: Record<string, string> = { meet: 'Meet', divisions: 'Divisions', events: 'Events', stations: 'Stations', athletes: 'Athletes' };
  const dirtyNames = ['meet', 'divisions', 'events', 'stations'].filter((s) => dirtySections.has(s)).map((s) => BUILDER_LABEL[s]);
  if (listingDirty) dirtyNames.push('Listing');
  if (dirtySections.has('athletes')) dirtyNames.push('Athletes');
  if (staffDirty) dirtyNames.push('Staff');
  // S18: what the Results tab prints, from the saved state (scores are read-only here, and an unsaved roster edit is
  // not a result yet)
  const results = hasResultsTab ? editorResults({ name: summary.name, slug: summary.slug, date: summary.date }, detail.state, summary.listing) : null;
  const jumpTo = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ block: 'start' });
    el.focus({ preventScroll: true });
  };
  // S14: the status chips are one line of text. Each word comes from meetStatus, as on the dashboard row.
  const scoreCount = workingState.results.length;
  const statusWords: string[] = [
    status.competition,
    `${summary.listing.isPublicListed ? 'Listed' : 'Unlisted'}${isLiveBackend() ? '' : ' (preview)'}`,
    ...(status.registrationPhrase !== null ? [status.registrationPhrase] : []),
    status.results,
    ...(scoreCount > 0 ? [`${scoreCount} recorded score${scoreCount === 1 ? '' : 's'}, read-only here`] : []),
    readiness.ok ? 'Ready to run' : `${readiness.problems.length} setup check${readiness.problems.length === 1 ? '' : 's'}`,
  ];
  // one primary action: the page the public sees right now (the entry form while it takes entries, else the show page)
  const primary = status.takesEntries
    ? { href: `/register/${summary.slug}`, label: 'Open registration page' }
    : summary.listing.isPublicListed && isLiveBackend()
      ? { href: `/shows/${summary.slug}`, label: 'Open show page' }
      : null;

  const onTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    if (requestTab(tabs[next].id)) tabRefs.current[next]?.focus();
  };

  return (
    <div data-meet-editor="" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/promoter"
          className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase text-zt-muted hover:text-zt-text"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to My Meets
        </Link>
      </div>

      {/* UI group D (12/2, S14): one status line and one primary action. The five boxed chips are words on one line. */}
      <section data-meet-header="" className="bg-zt-surface border border-zt-border rounded-2xl p-5 space-y-3">
        {!isLiveBackend() && (
          <p className="text-[11px] font-bold text-amber-300 bg-amber-500/10 border border-amber-500/40 rounded-xl px-3 py-2">
            Preview: this meet&apos;s data lives in this browser tab only, resets on reload, and nothing here is a real
            entry or a live meet. The live backend connects in a later milestone.
          </p>
        )}

        {detail.summary.listing.importedFrom && (
          <p role="note" className="text-[11px] font-bold text-zt-text bg-zt-inset border border-zt-border-strong rounded-xl px-3 py-2">
            Imported show. {detail.summary.listing.importedFrom.credit} Results are locked as published; the listing, host gym,
            sponsors and ownership are yours to edit.
          </p>
        )}

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
          <div className="min-w-0">
            <p data-meet-status="" className="zt-wide text-[13px] leading-snug text-ink">
              {statusWords.map((w, i) => (
                <React.Fragment key={i}>
                  {i > 0 && <span className="text-ink-muted mx-1.5" aria-hidden="true">·</span>}
                  <span className={i === 0 ? 'font-bold' : undefined}>{w}</span>
                </React.Fragment>
              ))}
            </p>
            <h1 className="text-2xl sm:text-3xl font-black text-zt-text mt-1 break-words">
              {workingState.meet.name}
            </h1>
            <div className="text-xs text-zt-muted mt-0.5 break-words">
              {workingState.meet.date || 'Date TBD'} · <code className="font-mono text-zt-text-2">/{workingState.meet.slug}</code> ·{' '}
              {workingState.divisions.length} divisions · {workingState.events.length} events ·{' '}
              {workingState.athletes.length} roster athletes · <span className="font-mono">ID {summary.serverId}</span>
            </div>
          </div>
          {/* UI group A (11/27, S12): the form link shows only while the form takes entries, as on the dashboard */}
          {primary && <Link href={primary.href} className={keyClass('pen', 'shrink-0 self-start md:self-auto')}>{primary.label}</Link>}
        </div>

        {!readiness.ok && (
          <p role="note" className="text-[13px] leading-snug text-ink">
            <span className="font-bold">Before this meet can run:</span> {readiness.problems.join(' · ')}
          </p>
        )}

        {/* The five tabs (group E, S15). They wrap on a phone, so none sits off screen. */}
        <div
          role="tablist"
          aria-label="Meet editor sections"
          className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-zt-border"
        >
          {tabs.map((tab, index) => {
            const active = shownTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onKeyDown={(e) => onTabKeyDown(e, index)}
                onClick={() => requestTab(tab.id)}
                aria-disabled={eventFormOpen && tab.id !== 'setup' ? true : undefined}
                className={`px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wide whitespace-nowrap border transition flex items-center gap-1.5 ${
                  active
                    ? 'bg-zt-primary text-zt-on-primary border-zt-primary shadow'
                    : eventFormOpen && tab.id !== 'setup'
                      ? 'bg-zt-inset text-zt-muted border-zt-border cursor-not-allowed'
                      : 'bg-zt-inset text-zt-text-2 border-zt-border hover:border-zt-border-strong'
                }`}
              >
                <span>
                  {tab.number}. {tab.label}
                </span>
                {dirtyTabIds.has(tab.id) && <span data-dirty-dot="" role="img" aria-label="unsaved changes" className="inline-block w-2 h-2 bg-current shrink-0" />}
                {tab.badge !== undefined && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-extrabold ${
                      active
                        ? 'bg-black/25 text-white'
                        : 'bg-zt-surface text-zt-primary border border-zt-border'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Active Section Content. Every section stays mounted so in-progress drafts (Listing fields, EventForm)
          survive tab switches; inactive panels are hidden with the HTML hidden attribute (M2). */}
      <div>
        <div role="tabpanel" id="panel-setup" aria-labelledby="tab-setup" hidden={shownTab !== 'setup'} className="flex flex-col gap-10">
          <div className="flex flex-col gap-1">
            <h2 className="zt-tab-head">{tabNo('setup')}. Setup</h2>
            {/* the four sections are one long page; this row jumps to each and marks the ones with unsaved work */}
            <nav aria-label="Setup sections" className="flex flex-wrap items-center gap-x-5 gap-y-0">
              {SETUP_PARTS.map((p) => {
                const n = p.id === 'divisions' ? workingState.divisions.length : p.id === 'events' ? workingState.events.length : p.id === 'stations' ? (workingState.meet.stations ?? []).length : null;
                return (
                  <button key={p.id} type="button" data-setup-jump={p.id} onClick={() => jumpTo(`setup-${p.id}`)} className={`${textLink} inline-flex items-center gap-1.5 min-h-11 text-[13px]`}>
                    <span>{p.label}</span>
                    {n !== null && <span className="font-sheet font-normal no-underline text-ink-muted">{n}</span>}
                    {(dirtySections.has(p.id) || (p.id === 'events' && eventFormOpen)) && <span data-seg-dirty="" role="img" aria-label="unsaved changes" className="inline-block w-2 h-2 bg-current shrink-0" />}
                  </button>
                );
              })}
            </nav>
          </div>
          <section id="setup-meet" tabIndex={-1} data-setup-part="meet" className="flex flex-col gap-3 scroll-mt-40 outline-none">
            <SheetMeetDetails {...sheetProps} />
          </section>
          <section id="setup-divisions" tabIndex={-1} data-setup-part="divisions" className="flex flex-col gap-3 scroll-mt-40 outline-none">
            <SheetDivisions {...sheetProps} />
          </section>
          <section id="setup-events" tabIndex={-1} data-setup-part="events" className="flex flex-col gap-3 scroll-mt-40 outline-none">
            <SheetEvents {...sheetProps} />
          </section>
          <section id="setup-stations" tabIndex={-1} data-setup-part="stations" className="flex flex-col gap-3 scroll-mt-40 outline-none">
            <SheetStations {...sheetProps} />
          </section>
          {isLiveBackend() && <TransferSection sb={getSupabase()} meetId={serverId} />}
        </div>

        <div role="tabpanel" id="panel-listing" aria-labelledby="tab-listing" hidden={shownTab !== 'listing'}>
          <ListingSection
            tabNumber={tabNo('listing')}
            meetDate={workingState.meet.date}
            meetName={workingState.meet.name}
            listing={summary.listing}
            onSaveListing={handleSaveListing}
            onDirtyChange={setListingDirty}
            handle={listingHandle}
            onRequestSave={handleSaveAll}
            ownerEmailUnconfirmed={ownerEmailUnconfirmed}
            sb={isLiveBackend() ? getSupabase() : null}
          />
        </div>

        <div role="tabpanel" id="panel-entries" aria-labelledby="tab-entries" hidden={shownTab !== 'entries'} className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <h2 className="zt-tab-head">{tabNo('entries')}. Entries</h2>
            <Segments
              label="Entries"
              value={entriesSeg}
              onChange={setEntriesSeg}
              options={[
                { id: 'registrations', label: 'Registrations', count: pendingRegCount > 0 ? `${pendingRegCount} pending` : registrations.length },
                { id: 'athletes', label: 'Athletes', count: workingState.athletes.length, dirty: dirtySections.has('athletes') },
                { id: 'email', label: 'Email' },
              ]}
            />
          </div>
          <div hidden={entriesSeg !== 'registrations'}>
            <RegistrationsSection
              registrations={registrations}
              divisions={workingState.divisions}
              athletes={workingState.athletes}
              meetDate={workingState.meet.date}
              onSetStatus={handleSetRegistrationStatus}
              blockedReason={registrationsBlockedReason}
              cards={registrationCards}
              onViewCard={handleViewCard}
            />
          </div>
          <div hidden={entriesSeg !== 'athletes'} className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
              <SheetAthletes {...sheetProps} />
            </div>
            <AthleteAccountsSection
              athletes={detail.state.athletes}
              divisions={detail.state.divisions}
              links={athleteLinks}
              onLink={handleLinkAthleteAccount}
              claims={claims}
              onResolveClaim={handleResolveClaim}
              blockedReason={isDirty ? 'Save or discard your roster changes first, then link accounts to the saved athletes.' : null}
            />
          </div>
          {/* 042 (feature gaps #10): broadcasts and reminders live with the registrations they go to */}
          <div hidden={entriesSeg !== 'email'}>
            <BroadcastSection
              meetId={serverId}
              meetName={workingState.meet.name}
              meetDate={workingState.meet.date}
              registrations={registrations}
              sb={isLiveBackend() ? getSupabase() : null}
              ownerEmailUnconfirmed={ownerEmailUnconfirmed}
            />
          </div>
        </div>

        <div role="tabpanel" id="panel-meetday" aria-labelledby="tab-meetday" hidden={shownTab !== 'meetday'} className="flex flex-col gap-6">
          {/* UI group E (12/2, S17): the tab opens on the check-in desk alone, the first thing used on meet morning.
              Staff and the codes and screen links are one tap away. */}
          <div className="flex flex-col gap-3">
            <h2 className="zt-tab-head">{tabNo('meetday')}. Meet Day</h2>
            <Segments
              label="Meet Day"
              value={meetDaySeg}
              onChange={setMeetDaySeg}
              options={[
                { id: 'desk', label: 'Check-in desk' },
                { id: 'staff', label: 'Staff', count: (summary.listing.staff ?? []).length || undefined, dirty: staffDirty },
                { id: 'codes', label: 'Codes & links' },
              ]}
            />
          </div>
          <div hidden={meetDaySeg !== 'desk'}>
            <CheckInDeskSection
              athletes={workingState.athletes}
              divisions={workingState.divisions}
              registrations={registrations}
              federation={summary.listing.federation}
              desk={desk}
              deskError={deskError}
              cards={registrationCards}
              blockedReason={registrationsBlockedReason}
              onUpdateAthlete={handleDeskAthlete}
              onSetCap={handleDeskCap}
            />
          </div>
          {/* 046 (feature gaps #12): who works the meet, and the printable briefing cards */}
          <div hidden={meetDaySeg !== 'staff'}>
            <StaffSection
              meetName={workingState.meet.name}
              meetDate={workingState.meet.date}
              listing={summary.listing}
              stations={workingState.meet.stations ?? []}
              divisions={workingState.divisions}
              events={workingState.events}
              units={workingState.meet.units}
              onSaveListing={handleSaveListing}
              onDirtyChange={setStaffDirty}
              handle={staffHandle}
            />
          </div>
          <div hidden={meetDaySeg !== 'codes'}>
            <MeetDaySection
              summary={summary}
              resultCount={workingState.results.length}
              onRotateCode={handleRotateJoinCode}
              onDelete={handleDeleteMeet}
            />
          </div>
        </div>

        {/* UI group E (12/2, S18): results get a tab of their own once there are any. The federation pack leads; under
            it the same five numbers and podiums the public show page and the post-meet report draw. */}
        {hasResultsTab && results && (
          <div role="tabpanel" id="panel-results" aria-labelledby="tab-results" hidden={shownTab !== 'results'} className="flex flex-col gap-6">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <div className="flex flex-col gap-1 min-w-0">
                <h2 className="zt-tab-head">{tabNo('results')}. Results</h2>
                <p data-results-state="" className="text-[13px] leading-snug text-ink max-w-2xl">
                  {results.isFinal
                    ? 'Final.'
                    : summary.listing.competitionStatus === 'completed'
                      ? 'Provisional: the meet is completed but its results are not marked final. Set them to Final on the Listing tab.'
                      : 'Provisional: the meet is not marked completed, so places can still change.'}
                  {/* Who can see them. An unlisted meet has no show page until its results are marked as sent (037). */}
                  {summary.listing.isPublicListed
                    ? ' These are the placings on the public show page.'
                    : summary.listing.resultsSubmittedAt
                      ? ' The meet is unlisted; its show page opens by direct link only.'
                      : ' The meet is unlisted, so it has no show page: list it on the Listing tab to publish these placings.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {summary.listing.isPublicListed && isLiveBackend() && <Key href={`/shows/${summary.slug}`} variant="line" className="!min-h-11 !px-4 !text-[12px]">Open show page</Key>}
                {summary.listing.competitionStatus === 'completed' && summary.listing.isPublicListed && isLiveBackend() && (
                  <Key href={reportHref(summary.slug)} variant="line" className="!min-h-11 !px-4 !text-[12px]">Post-meet report</Key>
                )}
              </div>
            </div>
            {summary.listing.competitionStatus === 'completed' && (
              <ResultsPackSection summary={summary} state={workingState} onMarkSubmitted={handleMarkResultsSubmitted} />
            )}
            <ResultsStats totals={results.totals} headingId="editor-field-heading" headingAs="h3" />
            {summary.listing.importedFrom ? (
              <p data-results-imported="" className="text-[13px] leading-snug text-ink max-w-2xl">
                Imported show: its placings are the ones published by {summary.listing.importedFrom.sourceName}, and they are locked.
                {summary.listing.isPublicListed && isLiveBackend() ? ' The show page prints them.' : ' The show page prints them once the show is listed.'}
              </p>
            ) : results.hasScores ? (
              <PodiumBlocks divisions={results.divisions} />
            ) : (
              <p className="text-[13px] leading-snug text-ink-muted">No scores recorded yet.</p>
            )}
          </div>
        )}
      </div>

      {/* UI group D (12/2, part 2 audit S7): one 48 px bar for the whole meet. It saves whichever tabs are dirty (builder,
          Listing, Staff), names them, prints a save error in place, and shows the time of the last save when clean. */}
      <SaveBar
        pin="always"
        barRef={dirtyBarRef}
        ariaLabel="Save meet changes"
        dirty={anyDirty}
        busy={savingState}
        label={unsavedLabel(dirtyNames)}
        savedLabel={savedAtLabel(summary.updatedAt)}
        note={saveNote}
        error={saveError}
        flash={navBlockedAt > 0}
        message={eventFormOpen
          ? navBlockedAt
            ? { text: 'Save or cancel the event form first. The other tabs stay locked until you do.', tone: 'red' }
            : { text: anyDirty ? `Event form open: Save here does not include its draft. ${unsavedLabel(dirtyNames)}` : 'Event form open: Save Event or Cancel it under Events on the Setup tab.' }
          : null}
        reasonId="meet-save-why"
        onSave={handleSaveAll}
        onDiscard={eventFormOpen ? undefined : handleDiscardAll}
      >
        {eventFormOpen && (
          <button type="button" onClick={() => setCloseFormSignal((n) => n + 1)} className={SAVE_BAR_KEY_LINE}>Discard draft</button>
        )}
      </SaveBar>
    </div>
  );
}
