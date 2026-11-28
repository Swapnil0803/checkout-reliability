/** Money is always integer minor units (paise). See DECISIONS.md D9. */
export type Product = {
  id: string;
  name: string;
  priceMinor: number;
  stock: number;
};

export type CartStatus = "open" | "checked_out";

export type Cart = {
  id: string;
  status: CartStatus;
  /** productId -> quantity. A Map keeps insertion order, so responses are stable. */
  items: Map<string, number>;
};

export type OrderLine = {
  productId: string;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
};

export type Order = {
  id: string;
  cartId: string;
  lines: OrderLine[];
  totalMinor: number;
  createdAt: string;
};
