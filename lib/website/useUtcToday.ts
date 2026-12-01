'use client';
// The calendar day for the one status function (lib/website/meetStatus.ts) on pages that render on the server and
// hydrate in the browser. Those pages are cached (revalidate 60 to 300 s) and a quiet page can be served from a render
// that is a day or more old. The first paint uses the day the server rendered with, so hydration matches; once mounted
// the browser's own UTC day takes over, so "Date passed" and a deadline that ran out overnight are right for the reader.
import { useEffect, useState } from 'react';
import { utcToday } from './meetStatus';

export function useUtcToday(serverToday: string): string {
  const [today, setToday] = useState(serverToday);
  useEffect(() => {
    const now = utcToday();
    if (now !== serverToday) setToday(now);
  }, [serverToday]);
  return today;
}
