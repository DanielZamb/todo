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
} as const;

export function Icon({ name }: { name: keyof typeof paths | "more" }) {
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
      {name === "more" ? (
        [6, 12, 18].map((cx) => (
          <circle
            key={cx}
            cx={cx}
            cy="12"
            r="1.55"
            fill="currentColor"
            stroke="none"
          />
        ))
      ) : (
        <path d={paths[name]} />
      )}
    </svg>
  );
}
