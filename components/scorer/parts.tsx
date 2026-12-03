'use client';
// Phase 5 (11/2): the scorer's form grammar, shared by every screen. A field is a ruled cell with a muted label over
// a pen-blue value; a choice is a strip of keys with the chosen one filled ink; a list is a ruled block of rows.
// Red pen is for scratches and refusals only. Nothing here takes the promoter's colour.
import React from 'react';

export const CAP = 'text-ink-muted tracking-[0.04em]';
const KEY_BASE = 'font-sheet uppercase font-bold rounded-none flex items-center justify-center gap-2 text-center select-none px-3 leading-tight disabled:cursor-not-allowed';
export const KEY = {
  line: `${KEY_BASE} bg-sheet text-ink border-2 border-rule`,
  pen: `${KEY_BASE} bg-pen text-pen-label`,
  ink: `${KEY_BASE} bg-ink text-sheet`,
  red: `${KEY_BASE} bg-sheet text-redpen border-2 border-redpen`,
  off: `${KEY_BASE} zt-key-off`,
} as const;
export type KeyVariant = keyof typeof KEY;

export function Key({ variant = 'line', size = 'md', className = '', disabled, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: KeyVariant; size?: 'sm' | 'md' | 'lg' }) {
  const h = size === 'sm' ? 'min-h-[34px] text-[11px]' : size === 'lg' ? 'min-h-[56px] text-[16px]' : 'min-h-[40px] text-[13px]';
  return <button type="button" disabled={disabled} className={`${disabled ? KEY.off : KEY[variant]} ${h} ${className}`} {...rest} />;
}

export function Row({ children, className = '', cols = 2 }: { children: React.ReactNode; className?: string; cols?: 2 | 3 }) {
  return <div className={`grid gap-2 ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'} ${className}`}>{children}</div>;
}

/** Section heading row: bold left, muted right. `as="h2"` (the website's meet editor, UI group D S14) makes the title a
 *  real heading in the one tab-heading tier; `as="h3"` (UI group E S15) is a section inside a tab, one tier down. The
 *  `zt-*` hooks are inert off the website. */
export function Sec({ children, right, className = '', id, as }: { children: React.ReactNode; right?: React.ReactNode; className?: string; id?: string; as?: 'h2' | 'h3' }) {
  const title = as === 'h2'
    ? <h2 className="zt-tab-head min-w-0 whitespace-nowrap overflow-hidden text-ellipsis">{children}</h2>
    : as === 'h3'
      ? <h3 className="zt-sub-head min-w-0">{children}</h3>
      : <span className="zt-sec-title min-w-0 whitespace-nowrap overflow-hidden text-ellipsis">{children}</span>;
  return (
    <div id={id} className={`zt-sec flex items-baseline justify-between gap-2 px-0.5 text-[12px] font-bold ${className}`}>
      {title}
      {right !== undefined && <span className={`zt-sec-right shrink-0 text-[10px] font-normal ${CAP}`}>{right}</span>}
    </div>
  );
}

export function Note({ children, className = '', id }: { children: React.ReactNode; className?: string; id?: string }) {
  return <p id={id} className={`zt-field-note text-[10px] leading-snug text-ink-muted normal-case mt-1 ${className}`}>{children}</p>;
}

/** A form cell. `wide` spans the two-column form block. */
export function Field({ label, children, wide, className = '', note, group }: { label?: React.ReactNode; children: React.ReactNode; wide?: boolean; className?: string; note?: React.ReactNode; group?: boolean }) {
  // `group`: the field holds a KeyGroup (radios), not one input. A <label> around buttons hands its text to the
  // first button as that radio's accessible name (Astra DR3-11, 11/3), so a group renders as a plain div and the
  // radiogroup's own aria-label does the naming.
  const Tag: 'label' | 'div' = group ? 'div' : 'label';
  return (
    <Tag className={`zt-field flex flex-col justify-center px-2 py-1.5 min-h-[44px] ${wide ? 'col-span-full' : ''} ${className}`}>
      {label !== undefined && <span className={`zt-field-label block text-[9px] mb-0.5 whitespace-nowrap overflow-hidden text-ellipsis ${CAP}`}>{label}</span>}
      {children}
      {note && <Note>{note}</Note>}
    </Tag>
  );
}

/** A read-only value in a field: pen when filled, muted when empty. */
export function Val({ children, empty, className = '' }: { children: React.ReactNode; empty?: boolean; className?: string }) {
  return <span className={`block text-[15px] font-bold whitespace-nowrap overflow-hidden text-ellipsis ${empty ? 'text-ink-muted font-normal' : 'text-pen'} ${className}`}>{children}</span>;
}

// `.zt-cell-input` (globals.css) is the unframed 32 px cell; inside a `.zt-field` on the website it is framed (group D S1)
const INPUT = 'zt-input zt-cell-input font-sheet !min-h-[32px] !py-1 !px-1.5 !border-0 !text-[15px] disabled:opacity-50';
export function TextInput({ className = '', ...rest }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={`${INPUT} ${className}`} />;
}
export function NumInput({ value, onChange, className = '', ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: number | string | undefined | null; onChange: (v: string) => void }) {
  return <input type="number" inputMode="decimal" {...rest} value={value === undefined || value === null ? '' : value} onChange={(e) => onChange(e.target.value)} className={`${INPUT} ${className}`} />;
}
export function Select({ className = '', children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative block">
      <select {...rest} className={`${INPUT} appearance-none pr-6 ${className}`}>{children}</select>
      <span aria-hidden="true" className="absolute right-1 top-1/2 -translate-y-1/2 text-[11px] pointer-events-none">&#x25BE;</span>
    </span>
  );
}

/** A strip of keys, one chosen. `inset` drops the outer border (for use inside a ruled cell). */
export function KeyGroup<T extends string>({ options, value, onChange, ariaLabel, disabled, size = 'sm', className = '', check = false, describedBy, locked = false }: {
  options: ReadonlyArray<{ value: T; label: React.ReactNode; disabled?: boolean }>;
  value: T | null | undefined;
  onChange: (v: T) => void;
  ariaLabel: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  /** Mark the chosen key with a check as well as the fill: for keys whose labels are themselves light / dark words. */
  check?: boolean;
  /** id of the line that says why the keys are off; read out with each key. The caller passes it only while the line
   *  is on the page (the keys may be off through a disabled fieldset, which this component cannot see). */
  describedBy?: string;
  /** The whole group is locked (through `disabled` or a disabled fieldset round it): on the website the chosen key
   *  shows a lock (UI group D S16). The scorer draws it as before. */
  locked?: boolean;
}) {
  const h = size === 'sm' ? 'min-h-[34px] text-[11px]' : 'min-h-[44px] text-[13px]';
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={`zt-block grid-flow-col auto-cols-fr ${className}`}>
      {options.map((o) => {
        const on = o.value === value;
        const off = disabled || o.disabled;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-describedby={describedBy}
            disabled={off}
            onClick={() => onChange(o.value)}
            className={`zt-cell-key font-sheet uppercase font-bold text-center leading-[1.05] px-1 flex items-center justify-center gap-1.5 ${h} ${on ? '!bg-ink text-sheet' : off ? 'text-ink-muted' : 'text-ink'}`}
          >
            {locked && on && (
              <svg data-lock aria-hidden="true" viewBox="0 0 24 24" className="zt-web-only w-3 h-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5">
                <rect x="5" y="11" width="14" height="10" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
            )}
            {check && on && <span aria-hidden="true" className="font-normal">&#x2713;</span>}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** List header cell and row cell. */
export function LH({ children, className = '' }: { children?: React.ReactNode; className?: string }) {
  return <div className={`px-1.5 min-h-[18px] flex items-center text-[9px] whitespace-nowrap ${CAP} ${className}`}>{children}</div>;
}
export function LR({ children, className = '', center, sel, ...rest }: React.HTMLAttributes<HTMLDivElement> & { center?: boolean; sel?: boolean }) {
  return (
    <div {...rest} className={`px-1.5 min-h-[28px] flex items-center text-[13px] whitespace-nowrap overflow-hidden text-ellipsis ${center ? 'justify-center text-center' : ''} ${sel ? '!bg-ink text-sheet' : ''} ${className}`}>
      {children}
    </div>
  );
}

/** A one-line notice in a ruled box: cap left, pen value right. */
export function Toast({ cap, children, tone = 'pen' }: { cap: React.ReactNode; children: React.ReactNode; tone?: 'pen' | 'red' | 'ink' }) {
  return (
    <div role="status" className="border-2 border-rule px-2 min-h-[30px] flex items-center justify-between gap-2 text-[11px]">
      <span className={CAP}>{cap}</span>
      <span className={`font-bold text-right min-w-0 ${tone === 'red' ? 'text-redpen' : tone === 'ink' ? 'text-ink' : 'text-pen'}`}>{children}</span>
    </div>
  );
}

export const NoMark = ({ children }: { children: React.ReactNode }) => (
  <span className="text-redpen font-bold"><span aria-hidden="true" className="font-normal">&#x2715;</span> {children}</span>
);
