/** Wide content that scrolls sideways inside its own box. It takes keyboard focus, so arrow keys can scroll it. */
export function Scroll({
  children,
  label = "Table",
  className = "scroll",
  as: Tag = "div",
}: {
  children: React.ReactNode;
  label?: string;
  className?: string;
  as?: "div" | "pre";
}) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable by keyboard
    <Tag className={className} tabIndex={0} role="region" aria-label={label}>
      {children}
    </Tag>
  );
}
