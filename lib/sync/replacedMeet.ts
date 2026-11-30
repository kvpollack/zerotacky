// What joining a meet by code would replace on this phone (UI group B, 11/30, part 2 S35). The join page prints it
// as a ruled note above the role keys. Another meet counts when it is a real meet or has scores; a fresh phone's
// untouched demo is not worth a warning. A meet with scores is snapshotted before the join (JoinClient.attachAs).
type OnPhone = { meet?: { id?: string; name?: string; isDemo?: boolean } | null; results?: unknown[] | null } | null | undefined;

export function replacedMeet(prev: OnPhone, incomingId: string | undefined): { name: string; scores: number } | null {
  if (!prev?.meet?.id || prev.meet.id === incomingId) return null;
  const scores = Array.isArray(prev.results) ? prev.results.length : 0;
  if (prev.meet.isDemo && scores === 0) return null;
  return { name: prev.meet.name || 'The meet on this phone', scores };
}
