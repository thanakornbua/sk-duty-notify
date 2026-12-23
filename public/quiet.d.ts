export function quietShifts(
  shifts: { code: string; name?: string; start?: string | null; end?: string | null }[], quiet: { start: string; end: string } | undefined,
): { shift: string; start: string; end: string; until: string | null }[];
