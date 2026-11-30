// The two judge keys: both solid, the same size (UI group B, 11/30, part 2 audit S28). GOOD LIFT is an ink fill (sport's
// convention: white light = good). NO LIFT is a red-pen fill with its label colour and an X glyph, so the call never
// rests on colour alone. Neither ever takes the promoter's colour.
// History: until 11/30 NO LIFT was a light key (sheet ground, 3 px red-pen border) after a 10/31 study finding that a
// dark red fill fades in direct sun. Kurt 11/27: a fair finding, unlikely to matter at most meets, and the bolder red
// reads better as the call. If an outdoor meet shows the fade, this is the place to bring the light key back.
import React from 'react';

type KeyProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { label?: string };

export function GoodLiftKey({ label = 'Good lift', className = '', ...rest }: KeyProps) {
  return (
    <button
      type="button"
      {...rest}
      className={`font-sheet uppercase font-bold bg-ink text-sheet rounded-none flex items-center justify-center gap-2 select-none disabled:opacity-40 ${className}`}
    >
      {label}
    </button>
  );
}

export default function NoLiftKey({ label = 'No lift', className = '', ...rest }: KeyProps) {
  return (
    <button
      type="button"
      {...rest}
      className={`font-sheet uppercase font-bold bg-redpen text-redpen-label rounded-none flex items-center justify-center gap-2 select-none disabled:opacity-40 ${className}`}
    >
      <span aria-hidden="true" className="text-[1.4em] leading-none font-normal">&#x2715;</span>
      {label}
    </button>
  );
}
