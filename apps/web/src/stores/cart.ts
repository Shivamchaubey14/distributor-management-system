import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface CartSlot {
  cycle: string;
  date: string;
  routeId: number;
}

interface CartState {
  /** User the cart belongs to; another user's cart is discarded on load. */
  ownerId: number | null;
  slot: CartSlot | null;
  /** productId → quantity. Prices are never stored: the server resolves them (D-06). */
  lines: Record<number, number>;
  /** Set while changing an existing order instead of placing a new one. */
  editing: { orderId: number; version: number; orderNumber: string | null } | null;
  claim: (userId: number) => void;
  setSlot: (slot: CartSlot) => void;
  setQuantity: (productId: number, quantity: number) => void;
  load: (
    slot: CartSlot,
    lines: { productId: number; quantity: number }[],
    editing?: CartState['editing'],
  ) => void;
  clear: () => void;
}

const EMPTY = { slot: null, lines: {}, editing: null };

/**
 * The distributor's cart (FR-CAT-07..09). Kept in browser storage so it
 * survives a reload; the line count and total are always derived from lines.
 */
export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
      ownerId: null,
      ...EMPTY,
      claim: (userId) => {
        if (get().ownerId !== userId) set({ ownerId: userId, ...EMPTY });
      },
      setSlot: (slot) => {
        const current = get().slot;
        const changed =
          !current ||
          current.cycle !== slot.cycle ||
          current.date !== slot.date ||
          current.routeId !== slot.routeId;
        // A different slot is a different order: an order being edited is let go.
        set(changed && get().editing ? { slot, editing: null, lines: {} } : { slot });
      },
      setQuantity: (productId, quantity) => {
        const lines = { ...get().lines };
        if (quantity > 0) lines[productId] = quantity;
        else delete lines[productId];
        set({ lines });
      },
      load: (slot, lines, editing = null) =>
        set({
          slot,
          editing,
          lines: Object.fromEntries(lines.map((l) => [l.productId, l.quantity])),
        }),
      clear: () => set({ ...EMPTY }),
    }),
    {
      name: 'dms.cart',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ ownerId: s.ownerId, slot: s.slot, lines: s.lines, editing: s.editing }),
    },
  ),
);

export function cartLines(lines: Record<number, number>) {
  return Object.entries(lines).map(([id, quantity]) => ({ productId: Number(id), quantity }));
}
