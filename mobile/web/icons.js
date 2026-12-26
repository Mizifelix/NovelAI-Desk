const paths = {
  pen: 'M14 5l5 5M3 21l5-1L21 7a2 2 0 000-3l-1-1a2 2 0 00-3 0L4 16zM13 21h8',
  bot: 'M12 3v4M10 3h4M3 11q0-4 4-4h10q4 0 4 4v5q0 4-4 4H7q-4 0-4-4zM8 12v2M16 12v2M1 12v3M23 12v3',
  image: 'M3 7q0-4 4-4h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4zM3 17l5-5 4 4 4-6 5 6M9 8a1 1 0 11-2 0a1 1 0 012 0',
  palette: 'M12 2a10 10 0 000 20c4 0 1-4 3-5s7 0 7-5A10 10 0 0012 2ZM7 10h.5M11 6.5h.5M16 8h.5M18 12h.5M7 15h.5',
  gem: 'M3 9l4-5h10l4 5-9 11zM3 9h18M9 9l3 11 3-11-3-5z',
  gear: 'M9 4l1-2h4l1 2 3 2 2 .1 2 4-2 2v1l2 2-2 4h-3l-2 1-1 2h-4l-1-2-2-1H4l-2-4 2-2v-1l-2-2 2-4h2zM15.5 12a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0',
  moon: 'M20.8 14A9 9 0 1110 3.2 7.6 7.6 0 0020.8 14z',
  sun: 'M17 12a5 5 0 11-10 0 5 5 0 0110 0M12 1v2M12 21v2M1 12h2M21 12h2M4 4l1.5 1.5m13 13L20 20M20 4l-1.5 1.5m-13 13L4 20',
  person: 'M14 8a4 4 0 11-8 0 4 4 0 018 0M2 20q0-5 8-5t8 5M17 5q5 3 0 6M19 15q3 1 3 4',
  expand: 'M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5',
  plus: 'M12 5v14M5 12h14',
  download: 'M12 3v12M7 10l5 5 5-5M4 15v5h16v-5',
  share: 'M12 15V3M7 8l5-5 5 5M6 11H4v10h16V11h-2',
  spark: 'M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9zM19 2v6m-3-3h6',
  sliders: 'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0M18 17a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0',
  eraser: 'M3 13L14 2l8 8-10 11H9l-6-6zM8 8l9 8M12 21h10',
  undo: 'M9 5l-6 6 6 6M3 11h11q7 0 7 8',
  redo: 'M15 5l6 6-6 6M21 11H10q-7 0-7 8',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
  star: 'M12 2l3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1z'
}
export function icon(el, name) {
  el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + paths[name] + '"/></svg>'
}
document.querySelectorAll('i[data-icon]').forEach(el => icon(el, el.dataset.icon))
