import { useId } from "react";

export function AppMark({ className }: { readonly className?: string }) {
  const fill = useId();
  return (
    <svg
      className={className}
      viewBox="0 0 1024 1024"
      role="img"
      aria-label="Todo"
    >
      <defs>
        <linearGradient id={fill} x1="0" y1="0" x2="0" y2="0.7">
          <stop offset="0" stopColor="rgb(145 80 255)" />
          <stop offset="1" stopColor="rgb(73 0 255)" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="228" fill={`url(#${fill})`} />
      <rect
        x="316"
        y="236"
        width="432"
        height="432"
        rx="104"
        fill="#fff"
        opacity="0.6"
        transform="translate(76 -56) rotate(10 532 452)"
      />
      <rect
        x="276"
        y="316"
        width="452"
        height="452"
        rx="108"
        fill="#fff"
        transform="translate(10 -30)"
      />
      <path
        d="M474.63 573.71 L593.24 441.92 A36 36 0 0 1 644.08 439.24 A36 36 0 0 1 646.76 490.08 L502.76 650.08 A36 36 0 0 1 450.54 651.46 L372.54 573.46 A36 36 0 0 1 372.54 522.54 A36 36 0 0 1 423.46 522.54 Z"
        fill="#6D28D9"
        transform="translate(3 -25)"
      />
    </svg>
  );
}

export function EmptyArt({ className }: { readonly className?: string }) {
  const top = useId();
  const glow = useId();
  return (
    <svg
      className={className}
      viewBox="0 0 240 180"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={top} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: "var(--chart-1)" }} />
          <stop offset="1" style={{ stopColor: "var(--chart-3)" }} />
        </linearGradient>
        <radialGradient id={glow} cx="0.5" cy="0.5" r="0.5">
          <stop
            offset="0"
            style={{ stopColor: "var(--chart-2)", stopOpacity: 0.28 }}
          />
          <stop
            offset="1"
            style={{ stopColor: "var(--chart-2)", stopOpacity: 0 }}
          />
        </radialGradient>
      </defs>
      <ellipse cx="120" cy="138" rx="96" ry="26" fill={`url(#${glow})`} />
      <g className="empty-art-stack">
        <path
          d="M120 122 L192 100 L120 78 L48 100 Z"
          style={{
            fill: "color-mix(in oklch, var(--chart-5) 30%, var(--muted))",
          }}
        />
        <path
          d="M48 100 L48 108 L120 130 L120 122 Z"
          style={{
            fill: "color-mix(in oklch, var(--chart-5) 45%, var(--muted))",
          }}
        />
        <path
          d="M192 100 L192 108 L120 130 L120 122 Z"
          style={{
            fill: "color-mix(in oklch, var(--chart-5) 60%, var(--muted))",
          }}
        />
        <path
          d="M120 106 L192 84 L120 62 L48 84 Z"
          style={{
            fill: "color-mix(in oklch, var(--chart-4) 35%, var(--muted))",
          }}
        />
        <path
          d="M48 84 L48 92 L120 114 L120 106 Z"
          style={{
            fill: "color-mix(in oklch, var(--chart-4) 50%, var(--muted))",
          }}
        />
        <path
          d="M192 84 L192 92 L120 114 L120 106 Z"
          style={{
            fill: "color-mix(in oklch, var(--chart-4) 65%, var(--muted))",
          }}
        />
        <g className="empty-art-top">
          <path d="M120 88 L192 66 L120 44 L48 66 Z" fill={`url(#${top})`} />
          <path
            d="M48 66 L48 74 L120 96 L120 88 Z"
            style={{ fill: "var(--chart-3)" }}
          />
          <path
            d="M192 66 L192 74 L120 96 L120 88 Z"
            style={{ fill: "var(--chart-4)" }}
          />
          <path
            d="M100 66 L114 72 L142 58"
            fill="none"
            stroke="white"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </g>
      <circle className="empty-art-spark" cx="196" cy="38" r="4" />
      <circle className="empty-art-spark" cx="40" cy="48" r="3" />
      <circle className="empty-art-spark" cx="210" cy="78" r="2.5" />
    </svg>
  );
}
