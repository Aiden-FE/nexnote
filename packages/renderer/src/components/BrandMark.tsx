/** NexNote Linked N mark. Keep geometry in sync with docs/brand/source/mark.svg. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      focusable="false"
      viewBox="0 0 512 512"
    >
      <rect x="16" y="16" width="480" height="480" rx="112" fill="#24235E" />
      <path d="M154 356V156" stroke="#FFF8EA" strokeLinecap="round" strokeWidth="64" />
      <path d="M358 156V356" stroke="#FFF8EA" strokeLinecap="round" strokeWidth="64" />
      <path d="M154 156L358 356" stroke="#F4774F" strokeLinecap="round" strokeWidth="64" />
    </svg>
  );
}
