/** The five sample shops. Colour is never the only signal: each shop also has a shape and a name. */
export const SHOPS = [
  {
    id: 1,
    name: "Marigold Textiles",
    short: "Marigold",
    dye: "methylene",
    shape: "circle",
    day: "#1F45C4",
    uv: "#5B8CFF",
  },
  {
    id: 2,
    name: "Juniper Books",
    short: "Juniper",
    dye: "rhodamine",
    shape: "triangle",
    day: "#B8005C",
    uv: "#FF3D94",
  },
  { id: 3, name: "Harbour Cycles", short: "Harbour", dye: "uranine", shape: "square", day: "#5A6B00", uv: "#C8FF1A" },
  {
    id: 4,
    name: "Saffron Kitchen",
    short: "Saffron",
    dye: "acridine",
    shape: "diamond",
    day: "#A34700",
    uv: "#FF9A3D",
  },
  {
    id: 5,
    name: "Tidewell Pharmacy",
    short: "Tidewell",
    dye: "malachite",
    shape: "hexagon",
    day: "#00705A",
    uv: "#1FE0B3",
  },
] as const;
export type Shop = (typeof SHOPS)[number];
export const shopById = (id: number) => SHOPS[id - 1] as Shop | undefined;
