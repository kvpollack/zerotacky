'use client';
// UI group D (12/2, part 2 audit S7 / S8): one save bar. 48 px, pinned to the bottom of the viewport while its form is
// on screen: what is unsaved on the left, Discard and Save on the right, the save error in the bar itself, and the
// time of the last save when there is nothing to save. The meet editor pins it always (one bar saves every dirty tab);
// Account and My Gym pin it while there is something to save and after a save made on this visit (the saved time is
// the confirmation, so it has to be in view); an untouched form ends with it like any other row.
import React from 'react';

const KEY = 'inline-flex items-center justify-center min-h-11 px-4 text-[13px] font-bold uppercase tracking-[0.04em] whitespace-nowrap outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-pen focus-visible:-outline-offset-2';
export const SAVE_BAR_KEY_LINE = `${KEY} border-l-2 border-rule text-ink hover:bg-ink hover:text-sheet`;
const KEY_PEN = `${KEY} bg-pen text-pen-label hover:bg-ink hover:text-sheet`;

export interface SaveBarProps {
  dirty: boolean;
  busy?: boolean;
  /** What is unsaved: 'Unsaved: Meet, Listing'. */
  label?: string;
  /** Printed when nothing is unsaved: 'Saved 2:02 PM'. */
  savedLabel?: string | null;
  /** One short fact after the saved line. */
  note?: string | null;
  error?: string | null;
  /** Replaces the left-hand line (the event form is open, the tabs are locked). */
  message?: { text: React.ReactNode; tone?: 'ink' | 'red' } | null;
  /** Omit inside a <form>: the Save key submits it. */
  onSave?: () => void;
  onDiscard?: () => void;
  saveLabel?: string;
  discardLabel?: string;
  pin?: 'always' | 'dirty';
  flash?: boolean;
  barRef?: React.Ref<HTMLDivElement>;
  ariaLabel?: string;
  /** Save is off for a reason of the page's own (a photo is uploading). */
  disabled?: boolean;
  /** Id for the 'No changes to save' line, so the Save key can point at it while it is off. */
  reasonId?: string;
  /** Last row of a ruled block: a top rule only, the block draws the rest. */
  flush?: boolean;
  /** Extra keys, before Discard. */
  children?: React.ReactNode;
}

export default function SaveBar({ dirty, busy = false, label, savedLabel, note, error, message, onSave, onDiscard, saveLabel = 'Save', discardLabel = 'Discard', pin = 'dirty', flash = false, barRef, ariaLabel = 'Save changes', disabled = false, reasonId, flush = false, children }: SaveBarProps) {
  const pinned = pin === 'always' || dirty || !!error || !!savedLabel || !!message;
  const red = flash || !!error;
  return (
    <div
      ref={barRef}
      tabIndex={-1}
      role="region"
      aria-label={ariaLabel}
      data-save-bar=""
      className={`${pinned ? 'sticky bottom-0 z-30' : ''} bg-sheet ${flush ? 'border-t-2' : 'border-2'} ${red ? 'border-redpen' : 'border-rule'} min-h-12 flex items-stretch outline-none pb-[env(safe-area-inset-bottom)]`}
    >
      <div className="flex-1 min-w-0 flex items-center px-3 py-1 text-[13px] leading-snug" aria-live="polite">
        {error ? (
          <span role="alert" className="font-bold text-redpen">{error}</span>
        ) : message ? (
          <span id={dirty ? undefined : reasonId} className={`font-bold ${message.tone === 'red' ? 'text-redpen' : 'text-ink'}`}>{message.text}</span>
        ) : dirty ? (
          <span className="font-bold text-ink line-clamp-2 [overflow-wrap:anywhere]" title={label || undefined}>{label || 'Unsaved changes'}</span>
        ) : (
          <span id={reasonId} className="text-ink-muted line-clamp-2">
            {savedLabel ? <><span data-saved-at="">{savedLabel}</span>{` \u00b7 ${note || 'no changes to save'}`}</> : `No changes to save${note ? ` \u00b7 ${note}` : ''}`}
          </span>
        )}
      </div>
      <div className="flex items-stretch shrink-0">
        {children}
        {dirty && onDiscard && (
          <button type="button" onClick={onDiscard} disabled={busy} className={SAVE_BAR_KEY_LINE}>{discardLabel}</button>
        )}
        <button type={onSave ? 'button' : 'submit'} onClick={onSave} disabled={!dirty || busy || disabled} aria-describedby={!dirty && !busy ? reasonId : undefined} className={`zt-cell-key ${KEY_PEN}`}>
          {busy ? 'Saving\u2026' : saveLabel}
        </button>
      </div>
    </div>
  );
}
