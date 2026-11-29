const paths = {
  qr: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 8h3v3H8zM15 8h2v2m-9 5v2h2m4-3h3v3',
  mountain: 'm2.5 18 6.4-11 3.4 5.8 2.8-4.6 6.4 9.8H2.5ZM7 10.4l2 1.1 1.8-.8',
  document: 'M6 2.7h8l4 4v14.6H6zM14 2.7v4h4M9 12h6m-6 4h6',
  drop: 'M12 2.7c2.7 4.1 6.5 7.9 6.5 12a6.5 6.5 0 0 1-13 0c0-4.1 3.8-7.9 6.5-12ZM9 15a3 3 0 0 0 3 3',
  check: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l2.5 2.5L16 9',
  caution: 'M10.6 4.2 3.1 18a1.4 1.4 0 0 0 1.2 2h15.4a1.4 1.4 0 0 0 1.2-2L13.4 4.2a1.6 1.6 0 0 0-2.8 0ZM12 9v4.2m0 3.3h.01',
  unknown: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9.4 9.1c.2-3 5.5-3 5.5.1 0 1.5-2.9 2-2.9 3.7m0 3.7h.01',
  people: 'M12 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v2',
  chart: 'M4 4v16h16M8 15l3-4 3 2 4-6',
};

export type IconName = keyof typeof paths;

export function Icon({ name }: { name: IconName }) {
  return <svg className="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
