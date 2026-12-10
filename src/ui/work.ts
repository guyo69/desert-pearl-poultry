// Kinds of work (11 Dec 2026, fewer colours): every action now shares the app's one green; the icon says
// what it is. WORK_COLOR and WORK_NAME stay for reference; no screen colours actions by kind any more.
export type Work = 'in' | 'out' | 'sell' | 'check' | 'loss' | 'spend' | 'make' | 'sheet';
export const WORK_COLOR: Record<Work, string> = {
  in: '--info', out: '--l-tuala', sell: '--l-farm', check: '--l-rayan', loss: '--f-none', spend: '--l-lucky', make: '--l-van', sheet: '--muted',
};
export const WORK_NAME: Record<Work, string> = {
  in: 'Coming in', out: 'Going out', sell: 'Selling and money in', check: 'Counting and readings', loss: 'Losses', spend: 'Money out', make: 'Producing', sheet: 'Whole-day sheets',
};
