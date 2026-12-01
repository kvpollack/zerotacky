'use client';

// UI group C (12/1, merged audit row 15): on a phone the two guides opened with a wall of jump keys (five on How It
// Works, ten on the first-show guide) that pushed the first step off the screen. Under sm the keys are replaced by this
// one control; from sm up the caller shows the keys and this hides. Picking an entry moves to that section the same way
// the keys do (the hash, so scroll-mt and the back button behave), then the control goes back to its label.
export default function JumpSelect({ label, options, className = '' }: {
  label: string;
  options: ReadonlyArray<{ id: string; title: string }>;
  className?: string;
}) {
  return (
    <select
      aria-label={label}
      value=""
      onChange={(e) => {
        const id = e.target.value;
        if (id) window.location.hash = id;
      }}
      className={`zt-input ${className}`}
    >
      <option value="" disabled>{label}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>{o.title}</option>
      ))}
    </select>
  );
}
