import type { Metadata } from 'next';
import Link from 'next/link';
import WebsiteShell from '@/components/website/WebsiteShell';
import ShowRows from '@/components/website/ShowRows';
import { Cap, Key, SectionCap, WebCell, textLink } from '@/components/website/sheet';
import { listPublicGyms, listPublicShows } from '@/lib/website/data';
import { canonical, organizationJsonLd, websiteJsonLd } from '@/lib/website/seo';
import JsonLd from '@/components/website/JsonLd';

export const metadata: Metadata = {
  title: 'ZeroTacky — Your one stop for strongman: shows, registration, live scoring, and a gym directory',
  description:
    'Find strongman competitions, run offline-first meets with multi-phone sync, and find gyms with strongman equipment.',
  ...canonical('/website'),
};

// Home sheet (UI transition Phase 3, 11/2; mockup hybrid/web_home.html). Copy is the 10/26 landing page's, reworded
// hero included (Kurt 11/2); only the drawing changed: ruled blocks, ink/line/pen keys, shows as a results table.
// UI group C (12/1, merged audit row 12): on a phone the three keys sat under a five-line heading and two paragraphs,
// FIND A SHOW at y 792 of an 844 px screen. The keys now follow the heading on phones (paragraphs after), FIND A SHOW
// is the one pen key on the page and the other keys are line or ink; the gym count is 28 px ink; the feature trio
// lost its cap line (cap + heading + paragraph three times over) and the second gym-directory pitch at the bottom of
// the page is gone (the hero key, the gym-owner cell and the equipment cell already say it).
export default async function WebsiteLandingPage() {
  const [showsRes, gymsRes] = await Promise.all([listPublicShows(), listPublicGyms()]);
  const shows = showsRes.data ?? [];
  const gyms = gymsRes.data ?? [];

  return (
    <WebsiteShell activeNav="home">
      <JsonLd data={[organizationJsonLd(), websiteJsonLd()]} />

      {/* Hero block: the pitch on the left, the gym-owner aside on the right (Kurt 10/20: the directory ships unclaimed) */}
      <section className="zt-block grid-cols-1 lg:grid-cols-[1fr_420px]">
        <WebCell pad="lg" className="gap-0">
          <Cap>For strongman promoters, judges, pit crew and athletes</Cap>
          <h1 className="text-[28px] sm:text-[40px] leading-[1.1] font-bold mt-1.5 mb-3.5 text-ink">
            Find strongman shows. Run meet day from a phone, no spreadsheet, no Wi-Fi.
          </h1>
          {/* Primary actions. In the DOM right after the heading, which is where a phone shows them; from `sm` they are
              ordered after the two paragraphs. */}
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 mb-4 sm:mb-0 sm:mt-[18px] sm:order-3" data-testid="hero-keys">
            <Key href="/shows" variant="pen">Find a Show</Key>
            <Key href="/demo" variant="line">Check Out a Demo Show</Key>
            <Key href="/gyms" variant="line">Strongman Gym Directory</Key>
          </div>

          <p className="text-[15px] sm:text-[17px] leading-[1.55] max-w-[760px] text-ink sm:order-1">
            ZeroTacky is a show and gym directory with a scorer that keeps working when the venue
            Wi-Fi dies. Judges put in reps, times, distances, rising bar heights and stone splits on
            their own phones. Pit crew get the plate stack and the rack pin for every athlete.
            Spectators follow the live scoreboard from the stands.
          </p>
          <p className="text-[15px] leading-[1.55] max-w-[760px] font-bold text-ink mt-3 sm:order-2">
            Athletes never pay. Finding shows, following your meets, your profile and the live scoreboard are
            free, and there is no paid tier coming.
          </p>

          <p className="text-[13px] leading-[1.55] text-ink-muted mt-4 max-w-[760px] sm:order-4">
            <strong className="text-ink">Check Out a Demo Show</strong> opens the meet-day scorer on this device loaded with a made-up show,
            so you can score and edit without touching anything real. To run your own meet, sign in and tap New Meet on{' '}
            <Link href="/promoter" className={textLink}>My Meets</Link>; the{' '}
            <Link href="/how-it-works/first-show" className={textLink}>first-show guide</Link> walks every tab.
          </p>
        </WebCell>

        <WebCell pad="lg" className="gap-3.5">
          <Cap>Gym owners</Cap>
          <h2 className="text-[22px] font-bold leading-tight text-ink">See if your gym is listed, then claim it.</h2>
          <div className="font-sheet text-[28px] leading-none text-ink">{gyms.length}</div>
          <p className="text-sm leading-[1.5] text-ink">
            We listed {gyms.length} strongman and powerlifting gyms from their own websites. Claiming yours lets you fix the details,
            list your implements, and link the shows you host. It is free.
          </p>
          <div className="flex mt-1">
            <Key href="/gyms" variant="ink">Find my gym</Key>
          </div>
        </WebCell>
      </section>

      {/* Grounded Capabilities Grid */}
      <section aria-labelledby="how-it-works-heading">
        <SectionCap id="how-it-works-heading">What ZeroTacky Does Today</SectionCap>
        <div className="zt-block grid-cols-1 md:grid-cols-3">
          <WebCell>
            <h3 className="text-base font-bold text-ink">One URL Before, During &amp; After the Meet</h3>
            <p className="text-sm leading-[1.5] text-ink-muted">
              Upcoming shows list divisions, event rules, and target weights, whether the show runs
              traditional weight classes or inclusive strength groups.
              Live shows link directly to the public scoreboard, and completed shows display
              finalized podiums and event-by-event breakdowns.
            </p>
          </WebCell>
          <WebCell>
            <h3 className="text-base font-bold text-ink">Judge Pad, Pit Crew Calculator &amp; Sync</h3>
            <p className="text-sm leading-[1.5] text-ink-muted">
              Every score is saved locally first and queued for sync. Volunteers join a meet via a
              6-character code on the <Link href="/join" className={textLink}>Join a Meet</Link> page, locking their phone to
              Judge, Pit Crew, or Spectator mode while the promoter manages divisions, events, and
              weights.
            </p>
          </WebCell>
          <WebCell>
            <h3 className="text-base font-bold text-ink">Know What Equipment a Gym Actually Has</h3>
            <p className="text-sm leading-[1.5] text-ink-muted">
              Browse gyms by equipment (logs, axles, yokes, stones, circus dumbbells, kegs), day-pass
              price, and drop-in policy so traveling athletes know where they can train for upcoming
              events.
            </p>
          </WebCell>
        </div>
      </section>

      {/* Shows as a results table */}
      <section aria-labelledby="sample-shows-heading">
        <SectionCap
          id="sample-shows-heading"
          aside={
            <Link href="/shows" className="inline-flex items-center min-h-11 -my-2 text-xs font-bold uppercase tracking-[0.04em] text-ink underline underline-offset-4 decoration-1 hover:text-pen whitespace-nowrap">
              View All ({shows.length}) →
            </Link>
          }
        >
          Shows in the Directory
        </SectionCap>
        <p className="text-[13px] text-ink-muted mb-2.5 -mt-1">
          The latest listed shows. Anything marked Demo is a fictional sample of what a listing looks
          like before, during and after a meet.
        </p>
        <ShowRows shows={shows.slice(0, 4)} ariaLabelledby="sample-shows-heading" />
      </section>

      {/* Secondary entry point: the account */}
      <section className="zt-block grid-cols-1">
        <WebCell pad="lg" className="justify-between gap-4">
          <div className="space-y-2">
            <Cap>One Account</Cap>
            <h2 className="text-[22px] font-bold leading-tight text-ink">Athlete, Promoter &amp; Gym Owner in One Sign-In</h2>
            <p className="text-sm leading-[1.5] text-ink-muted">
              One person can compete, promote shows, and manage a gym listing. Sign in once to run your
              meets, claim your gym, pick a username and show up in the Athletes list.
            </p>
          </div>
          <div className="flex">
            <Key href="/website/account" variant="line">Open your account →</Key>
          </div>
        </WebCell>
      </section>
    </WebsiteShell>
  );
}
