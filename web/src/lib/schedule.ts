import type { CompactScheduleMatch } from './types';

export function matchCandidates(schedule: CompactScheduleMatch[], level: string, number: number) {
  return schedule.filter(m => m.m === number && (!m.c || m.c === level));
}

// Older setup QR codes omit the set. Only use an unambiguous row.
export function resolveMatch(candidates: CompactScheduleMatch[], selectedSet: string) {
  const rows = selectedSet ? candidates.filter(m => m.s === Number(selectedSet)) : candidates;
  return rows.length === 1 ? rows[0] : undefined;
}

export function stationTeam(match: CompactScheduleMatch | undefined, assigned: string): string {
  const [color, position] = assigned.split(' ');
  const teams = color === 'Red' ? match?.r : color === 'Blue' ? match?.b : undefined;
  return teams?.[Number(position) - 1] ?? '';
}
