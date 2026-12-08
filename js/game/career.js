// The operator's career across every site: what the site jobs have paid in all and the rank that
// has earned. Nothing is locked behind it; it is something to work towards between the digging.
// Kept in localStorage (a private window just starts every session as a trainee).
const KEY = 'groundwork.career.v1';

export const RANKS = [
  { at: 0, name: 'Trainee' },
  { at: 1500, name: 'Groundworker' },
  { at: 5000, name: 'Plant operator' },
  { at: 12000, name: 'Skilled operator' },
  { at: 25000, name: 'Lead operator' },
  { at: 50000, name: 'Site foreman' },
  { at: 100000, name: 'Contractor' },
  { at: 200000, name: 'Earthmoving legend' },
];

export const euro = (n) => '€' + Math.round(n).toLocaleString('en-IE');

export function loadCareer() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (c && Number.isFinite(c.earned)) return { earned: Math.max(0, c.earned), jobs: c.jobs | 0 };
  } catch { /* storage blocked */ }
  return { earned: 0, jobs: 0 };
}

export function saveCareer(c) {
  try { localStorage.setItem(KEY, JSON.stringify({ earned: c.earned, jobs: c.jobs })); } catch { /* storage blocked */ }
}

export function rankOf(earned) {
  let r = 0;
  for (let i = 0; i < RANKS.length; i++) if (earned >= RANKS[i].at) r = i;
  return r;
}

// where the career stands: the rank, the next one and how far along to it (f 0..1)
export function careerInfo(c = loadCareer()) {
  const i = rankOf(c.earned), cur = RANKS[i], next = RANKS[i + 1];
  return {
    ...c, rank: i, name: cur.name, next: next ? next.name : null,
    toNext: next ? next.at - c.earned : 0, f: next ? (c.earned - cur.at) / (next.at - cur.at) : 1,
  };
}

// a job paid: add it to the career; returns the new rank's name when it was a promotion
export function addPay(pay) {
  const c = loadCareer(), r0 = rankOf(c.earned);
  c.earned += pay;
  c.jobs++;
  saveCareer(c);
  const r1 = rankOf(c.earned);
  return r1 > r0 ? RANKS[r1].name : null;
}
