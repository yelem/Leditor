/**
 * Line icons drawn as SVG (24px grid, Lucide-style strokes), so they render
 * crisply and the same on every system, unlike font glyphs such as ✕ or ▸.
 */
const PATHS = {
  x: ['M18 6 6 18', 'm6 6 12 12'],
  check: ['M20 6 9 17l-5-5'],
  chevronRight: ['m9 18 6-6-6-6'],
  chevronDown: ['m6 9 6 6 6-6'],
  swap: ['m16 3 4 4-4 4', 'M20 7H4', 'm8 21-4-4 4-4', 'M4 17h16'],
  wholeWord: ['M10 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', 'M10 9v6', 'M20 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', 'M14 7v8', 'M22 17v1a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-1'],
  chevronUp: ['m18 15-6-6-6 6'],
  arrowUp: ['m5 12 7-7 7 7', 'M12 19V5'],
  arrowDown: ['M12 5v14', 'm19 12-7 7-7-7'],
  enter: ['M9 10 4 15l5 5', 'M20 4v7a4 4 0 0 1-4 4H4'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  stop: ['M7 7h10v10H7z'],
  pencil: ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  maximize: ['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3'],
  minimize: ['M8 3v3a2 2 0 0 1-2 2H3', 'M21 8h-3a2 2 0 0 1-2-2V3', 'M3 16h3a2 2 0 0 1 2 2v3', 'M16 21v-3a2 2 0 0 1 2-2h3'],
  reset: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
  undo: ['M3 7v6h6', 'M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13'],
  folder: [
    'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'
  ],
  file: ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4'],
  trash: [
    'M3 6h18',
    'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6',
    'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'
  ],
  redo: ['M21 7v6h-6', 'M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7'],
  arrowLeft: ['m12 19-7-7 7-7', 'M19 12H5'],
  canvas: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M7 8h4v4H7z', 'M14 15h3', 'M11 10c3 0 1 5 3 5'],
  cursor: ['m4 4 7.07 17 2.51-7.39L21 11.07z'],
  hand: [
    'M18 11V6a2 2 0 0 0-4 0',
    'M14 10V4a2 2 0 0 0-4 0v2',
    'M10 10.5V6a2 2 0 0 0-4 0v8',
    'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15'
  ],
  brush: ['m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08', 'M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z'],
  marker: ['m9 11-6 6v3h9l3-3', 'm22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4'],
  eraser: ['m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21', 'M22 21H7', 'm5 11 9 9'],
  textMap: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M15 3v18', 'M7 8h4', 'M7 12h4', 'M7 16h4'],
  search: ['M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z', 'm21 21-5-5'],
  text: ['M4 7V4h16v3', 'M9 20h6', 'M12 4v16'],
  note: ['M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z', 'M15 3v4a2 2 0 0 0 2 2h4'],
  rect: ['M3 5h18v14H3z'],
  round: ['M7 5h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4Z'],
  ellipse: ['M12 4c5 0 9 3.6 9 8s-4 8-9 8-9-3.6-9-8 4-8 9-8Z'],
  diamond: ['m12 2 10 10-10 10L2 12z'],
  triangle: ['M12 4 22 20H2z'],
  link: ['M5 19 19 5', 'M9 5h10v10'],
  frame: ['M22 6H2', 'M22 18H2', 'M6 2v20', 'M18 2v20'],
  person: ['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', 'M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z'],
  place: ['M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z', 'M12 7a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z'],
  item: ['m21 8-9-5-9 5v8l9 5 9-5Z', 'm3 8 9 5 9-5', 'M12 13v8'],
  event: ['M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z', 'M16 2v4', 'M8 2v4', 'M3 10h18'],
  image: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M9 7a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z', 'm21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21'],
  sliders: ['M4 6h10', 'M18 6h2', 'M4 12h2', 'M10 12h10', 'M4 18h8', 'M16 18h4', 'M16 4v4', 'M8 10v4', 'M14 16v4'],
  heart: ['M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8Z'],
  sparkles: ['m12 3 1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3Z'],
  bold: ['M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8'],
  italic: ['M19 4h-9', 'M14 20H5', 'M15 4 9 20'],
  underline: ['M6 4v6a6 6 0 0 0 12 0V4', 'M4 20h16'],
  strike: ['M16 4H9a3 3 0 0 0-2.83 4', 'M14 12a4 4 0 0 1 0 8H6', 'M4 12h16'],
  listBullet: ['M9 6h12', 'M9 12h12', 'M9 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  listOrdered: ['M10 6h11', 'M10 12h11', 'M10 18h11', 'M4 6h1v4', 'M4 10h2', 'M6 18H4c0-1 2-2 2-3s-1-1.5-2-1'],
  alignLeft: ['M3 6h18', 'M3 12h12', 'M3 18h14'],
  alignCenter: ['M3 6h18', 'M7 12h10', 'M5 18h14'],
  alignRight: ['M3 6h18', 'M9 12h12', 'M7 18h14'],
  objLeft: ['M3 3v18', 'M7 6h13v4H7z', 'M7 14h7v4H7z'],
  objCenterX: ['M12 3v3', 'M12 10v4', 'M12 18v3', 'M5 6h14v4H5z', 'M8 14h8v4H8z'],
  objRight: ['M21 3v18', 'M4 6h13v4H4z', 'M10 14h7v4h-7z'],
  objTop: ['M3 3h18', 'M6 7h4v13H6z', 'M14 7h4v7h-4z'],
  objCenterY: ['M3 12h3', 'M10 12h4', 'M18 12h3', 'M6 5h4v14H6z', 'M14 8h4v8h-4z'],
  objBottom: ['M3 21h18', 'M6 4h4v13H6z', 'M14 10h4v7h-4z'],
  pipette: ['M2 22l1-1h3l9-9', 'M3 21v-3l9-9', 'M15 6l3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3z'],
  layGrid: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z'],
  layRow: ['M2 9h5v6H2z', 'M9.5 9h5v6h-5z', 'M17 9h5v6h-5z'],
  layColumn: ['M9 2h6v5H9z', 'M9 9.5h6v5H9z', 'M9 17h6v5H9z'],
  layLinks: ['M9 3h6v5H9z', 'M3 16h6v5H3z', 'M15 16h6v5h-6z', 'M12 8v4', 'M6 16v-4h12v4'],
  distributeX: ['M3 3v18', 'M21 3v18', 'M9 7h6v10H9z'],
  distributeY: ['M3 3h18', 'M3 21h18', 'M7 9h10v6H7z']
} as const

export type IconName = keyof typeof PATHS

interface IconProps {
  name: IconName
  size?: number
  /** Stroke width in grid units (the dots of "more" are drawn thicker). */
  stroke?: number
  className?: string
}

export function Icon({ name, size = 14, stroke = 2, className }: IconProps): JSX.Element {
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3 : stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
