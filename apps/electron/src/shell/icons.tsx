const paths = {
  all: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  today:
    "M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  overdue: "M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  scheduled:
    "M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  inbox: "M3 13l3-8h12l3 8v6H3v-6Zm0 0h5l2 3h4l2-3h5",
  settings:
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm2-5h-4l-1 3-3 1-3 3v4l3 3 3 1 1 3h4l1-3 3-1 3-3v-4l-3-3-3-1-1-3Z",
  chevrons: "m8 9 4-4 4 4m-8 6 4 4 4-4",
  compact: "M4 4l5 5m0-5v5H4m16 11-5-5m5 0h-5v5",
  expand: "M9 9 4 4m0 5V4h5m6 11 5 5m0-5v5h-5",
  back: "M20 12H4m7-7-7 7 7 7",
  forward: "m9 6 6 6-6 6",
  history: "M3 12a9 9 0 1 1 3 6.7M3 5v7h7m2-5v5l3 2",
  open: "M6 18 18 6M8 6h10v10",
  add: "M12 5v14M5 12h14",
  circle: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  check: "m5 12 4 4L19 6",
  search: "M16 16l5 5M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z",
  filters: "M4 6h8m4 0h4m-6-2v4M4 12h4m4 0h8m-10-2v4M4 18h11m4 0h1m-3-2v4",
  moon: "M20.4 15.2A8.5 8.5 0 0 1 8.8 3.6a8.5 8.5 0 1 0 11.6 11.6Z",
  copy: "M8 8h12v12H8zM4 16V4h12",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9H3V7Z",
  panel: "M3 4h18v16H3zM9 4v16",
  close: "M18 6 6 18M6 6l12 12",
  title: "M4 7V4h16v3M9 20h6M12 4v16",
  description: "M13 4v16M17 4v16M19 4H9.5a4.5 4.5 0 0 0 0 9H13",
  dates:
    "M16 14v2.2l1.6 1M16 2v4M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5M3 10h5M8 2v4M22 16a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z",
  chevronDown: "m6 9 6 6 6-6",
  chevronLeft: "m15 18-6-6 6-6",
  chevronRight: "m9 18 6-6-6-6",
  calendarDays:
    "M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01",
  recurrence:
    "m17 2 4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14m-14 16-4-4 4-4m14-1v1a4 4 0 0 1-4 4H3",
  priority:
    "M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528",
  tags: "M4 9h16M4 15h16M10 3 8 21m8-18-2 18",
  energy:
    "M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",
  estimate: "M10 2h4m-2 12 3-3m-3 11a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z",
  fields: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
  attachment:
    "m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48",
  network:
    "M16 16h6v6h-6zM2 16h6v6H2zM9 2h6v6H9zM5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3M12 12V8",
  lock: "M7 11V7a5 5 0 0 1 10 0v4M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z",
  circleCheck: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-13 0 2 2 4-4",
  user: "M20 21a8 8 0 0 0-16 0M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  users:
    "M16 21a7 7 0 0 0-14 0M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 9a6 6 0 0 0-4-5.7M16 4.2a4 4 0 0 1 0 7.6",
  alert: "M12 8v4m0 4h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  activity: "M22 12h-4l-3 9L9 3l-3 9H2",
  refresh: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5",
  pause: "M10 4H6v16h4V4ZM18 4h-4v16h4V4Z",
  play: "M6 3 20 12 6 21 6 3Z",
  hidden:
    "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  more: "M7.55 12a1.55 1.55 0 1 1-3.1 0 1.55 1.55 0 0 1 3.1 0Zm6 0a1.55 1.55 0 1 1-3.1 0 1.55 1.55 0 0 1 3.1 0Zm6 0a1.55 1.55 0 1 1-3.1 0 1.55 1.55 0 0 1 3.1 0Z",
} as const;

export type IconName = keyof typeof paths;

/** Build a static `<svg>` element for hoisting in dense list rows without extra component fibers. */
export function iconElement(name: IconName) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d={paths[name]}
        fill={name === "more" ? "currentColor" : undefined}
        stroke={name === "more" ? "none" : undefined}
      />
    </svg>
  );
}

export function Icon({ name }: { name: IconName }) {
  return iconElement(name);
}
