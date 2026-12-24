import { shopById } from "@/lib/shops";

const PATHS: Record<string, React.ReactNode> = {
  circle: <circle cx="8" cy="8" r="6" />,
  triangle: <path d="M8 1.8 14.6 13.6H1.4z" />,
  square: <path d="M2.4 2.4h11.2v11.2H2.4z" />,
  diamond: <path d="M8 .9 15.1 8 8 15.1.9 8z" />,
  hexagon: <path d="M4.4 1.8h7.2L15.2 8l-3.6 6.2H4.4L.8 8z" />,
};
/** A shop's shape in its own dye. Shape and name always travel with the colour. */
export function ShopShape({ id, size = 14 }: { id: number; size?: number }) {
  const shop = shopById(id);
  if (!shop) return null;
  return (
    <svg
      className={`c${id}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      style={{ flex: "none" }}
    >
      {PATHS[shop.shape]}
    </svg>
  );
}
