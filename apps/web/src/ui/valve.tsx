/** The product's one symbol: a crossbleed valve. The bar along the pipe means open, across it means closed. */
export function Valve({ open = false, size = 28, title }: { open?: boolean; size?: number; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.6}
      strokeLinecap="round"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      <circle cx="16" cy="16" r="8.5" />
      <path d="M1.8 16h5.4M24.8 16h5.4" />
      <path
        d="M16 11v10"
        style={{
          transform: `rotate(${open ? 90 : 0}deg)`,
          transformOrigin: "16px 16px",
          transition: "transform .35s cubic-bezier(.3,1.4,.5,1)",
        }}
      />
    </svg>
  );
}
