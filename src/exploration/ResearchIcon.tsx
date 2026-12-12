const strokes = {
  focus: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  search: 'M17.5 10.5a7 7 0 1 0-14 0 7 7 0 0 0 14 0ZM16 16l5 5',
  add: 'M12 5v14M5 12h14',
  journal: 'M6 3h13v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 15a2 2 0 0 1 2-2h13M9 7h6M9 10h4',
  structure: 'm3 7 9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4',
  evaluate: 'M4 4v16h17M8 16v-5m5 5V6m5 10V9',
  collaborate: 'M9 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0ZM2 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0Zm14 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0ZM10 9l-4 6m8-6 4 6M8 18h8',
  next: 'm9 5 7 7-7 7',
  discuss: 'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-6 4V5a1 1 0 0 1 1-1ZM7 9h10M7 12h6',
  write: 'm4 16 12-12q1-1 2 0l2 2q1 1 0 2L8 20l-5 1 1-5Zm10-10 4 4',
  history: 'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l3 2',
};

export function ResearchIcon({ name }: { name: keyof typeof strokes }) {
  return <svg className="research-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={strokes[name]} /></svg>;
}
