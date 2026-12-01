import type { Metadata } from 'next';
import Link from 'next/link';
import WebsiteShell from '@/components/website/WebsiteShell';
import { Cap, Key, WebCell, actionLink, keyClass, textLink } from '@/components/website/sheet';
import JumpSelect from '@/components/website/JumpSelect';
import { FIRST_SHOW_INTRO, FIRST_SHOW_OUTRO, FIRST_SHOW_STEPS, GUIDE_IMAGE_SIZES } from '@/lib/website/firstShow';
import { canonical } from '@/lib/website/seo';

export const metadata: Metadata = {
  title: 'Set up your first show | ZeroTacky',
  description:
    'A promoter walkthrough: one strongman meet from a blank screen to meet day, with a picture of every screen and what each step changes on the public side.',
  ...canonical('/how-it-works/first-show'),
};

// Kurt 10/21: the promoter guide replaces the demo-centric approach. Copy and screenshots are keyed in
// lib/website/firstShow.ts so a test can check every image exists and every link lands on a real route.
// Hand redraw in the sheet grammar (11/5): each step is one ruled block: number + title cell, text cell, a grey
// "On the public side" cell, then one cell per screenshot. Jump links are small line keys.
// UI group C (12/1, merged audit rows 15 and 16): the step number sits on the heading's line; "On the public side" is
// an indented note in the text cell, not a grey cell of its own; a phone gets one "Jump to step" control in place of
// the ten keys; each screenshot is a link to the full-size picture with a 44 px "View full-size" line under it, and
// the picture has one 1 px rule (it had a 2 px border inside the ruled cell).
const H1 = 'text-[28px] sm:text-[34px] font-bold leading-[1.05] text-ink';
const H2 = 'text-[22px] font-bold leading-tight text-ink';
const LEDE = 'text-[15px] leading-relaxed text-ink max-w-3xl';
const BODY = 'text-[14px] leading-relaxed text-ink';
const JUMP = keyClass('line', 'min-h-10 px-3.5 text-[12px] normal-case tracking-normal');

export default function FirstShowPage() {
  return (
    <WebsiteShell activeNav="how">
      <div className="flex flex-col gap-7">
        <div className="flex flex-col gap-3">
          <Link href="/how-it-works" className="inline-flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-[0.04em] text-ink-muted hover:text-ink no-underline self-start">
            <span aria-hidden="true">←</span> How It Works
          </Link>
          <Cap as="span">Promoter guide</Cap>
          <h1 className={H1}>{FIRST_SHOW_INTRO.title}</h1>
          <p className={LEDE}>{FIRST_SHOW_INTRO.lede}</p>
          <div className="zt-block grid-cols-1 max-w-3xl">
            <WebCell>
              <Cap as="h2">What you need</Cap>
              <ul className="flex flex-col gap-1.5">
                {FIRST_SHOW_INTRO.needs.map((n) => (
                  <li key={n} className={`${BODY} pl-4 relative before:content-['·'] before:absolute before:left-0 before:font-bold before:text-pen`}>{n}</li>
                ))}
              </ul>
            </WebCell>
          </div>
          <nav aria-label="Steps" className="pt-1">
            <JumpSelect
              label="Jump to step"
              className="sm:hidden"
              options={FIRST_SHOW_STEPS.map((s, i) => ({ id: s.id, title: `${i + 1}. ${s.title}` }))}
            />
            <div className="hidden sm:flex flex-wrap gap-2">
              {FIRST_SHOW_STEPS.map((s, i) => (
                <a key={s.id} href={`#${s.id}`} className={JUMP}>
                  <span className="font-sheet text-pen text-[15px]" aria-hidden="true">{i + 1}</span> {s.title}
                </a>
              ))}
            </div>
          </nav>
        </div>

        {FIRST_SHOW_STEPS.map((step, i) => (
          <section key={step.id} id={step.id} aria-labelledby={`${step.id}-heading`} className="zt-block grid-cols-1 scroll-mt-24">
            <div className="flex flex-col gap-1 px-4 py-4 sm:px-5 min-w-0">
              <Cap as="span">{step.where}</Cap>
              <div className="flex items-baseline gap-3">
                <span className="font-sheet text-pen text-[34px] leading-none shrink-0" aria-hidden="true">{i + 1}</span>
                <h2 id={`${step.id}-heading`} className={H2}>{step.title}</h2>
              </div>
            </div>
            <WebCell className="gap-3">
              <div className="flex flex-col gap-3 max-w-3xl">
                {step.body.map((p) => (
                  <p key={p} className={BODY}>{p}</p>
                ))}
              </div>
              {step.link && (
                <Link href={step.link.href} className={`text-[13px] ${textLink} self-start`}>{step.link.label} <span aria-hidden="true">→</span></Link>
              )}
              <div data-testid="public-side-note" className="ml-1 mt-1 flex max-w-3xl flex-col gap-1 border-l-2 border-rule pl-4">
                <Cap as="span">On the public side</Cap>
                <p className={BODY}>{step.publicSide}</p>
              </div>
            </WebCell>
            {step.images.map((img) => (
              <figure key={img.src} className="flex flex-col px-4 pt-4 pb-1 sm:px-5 min-w-0">
                <a href={img.src} target="_blank" rel="noopener noreferrer" className="flex flex-col no-underline">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.src}
                    alt={img.alt}
                    width={GUIDE_IMAGE_SIZES[img.src]?.width}
                    height={GUIDE_IMAGE_SIZES[img.src]?.height}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-auto border border-rule"
                  />
                  <span className={`${actionLink} self-start text-[13px]`}>View full-size</span>
                </a>
                {img.caption && <figcaption className="pb-2 text-[12px] text-ink-muted">{img.caption}</figcaption>}
              </figure>
            ))}
          </section>
        ))}

        <section aria-labelledby="after-heading" className="zt-block grid-cols-1">
          <WebCell pad="lg" className="gap-3">
            <h2 id="after-heading" className={H2}>{FIRST_SHOW_OUTRO.title}</h2>
            <p className={`${BODY} max-w-3xl`}>{FIRST_SHOW_OUTRO.body}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Key href="/promoter" variant="pen">Open My Meets</Key>
              <Key href="/how-it-works#faq" variant="line">Promoter FAQ</Key>
            </div>
          </WebCell>
        </section>
      </div>
    </WebsiteShell>
  );
}
