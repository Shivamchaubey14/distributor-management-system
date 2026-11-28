/**
 * The order being built: the delivery slot, quantities per product, and, when
 * changing an existing order, which one. Quantities are always in pieces.
 */
import { create } from 'zustand';
import { cacheGet, cachePut } from '@/lib/offline/db';
import type { BusinessDate } from '@dms/domain';
import { liveProduct } from '@/lib/catalogue-live';
import type { CartLines, CycleCode } from '@/lib/demo-orders';

export interface CartSlot {
  cycle: CycleCode;
  date: BusinessDate;
}

interface CartState {
  slot: CartSlot | null;
  lines: CartLines;
  editing: { orderId: number; orderNumber: string | null } | null;
  setSlot: (slot: CartSlot) => void;
  setQuantity: (productId: number, quantity: number) => void;
  load: (slot: CartSlot, lines: CartLines, editing: CartState['editing']) => void;
  clear: () => void;
}

/**
 * The dairy's ordering rules (Products: minimum quantity and multiples,
 * FR-ORD-04): going up rounds up to the next allowed quantity, going down
 * rounds down, and below the minimum the line is removed.
 */
function snap(productId: number, before: number, quantity: number): number {
  if (quantity <= 0) return 0;
  const p = liveProduct(productId);
  const k = Math.max(1, p?.orderMultiple ?? 1);
  const min = Math.ceil(Math.max(1, p?.minOrderQty ?? 1) / k) * k;
  if (quantity >= before) return Math.max(min, Math.ceil(quantity / k) * k);
  const down = Math.floor(quantity / k) * k;
  return down < min ? 0 : down;
}

export const useCart = create<CartState>((set) => ({
  slot: null,
  lines: {},
  editing: null,
  setSlot: (slot) => set({ slot }),
  setQuantity: (productId, quantity) =>
    set((s) => {
      const lines = { ...s.lines };
      const q = snap(productId, s.lines[productId] ?? 0, quantity);
      if (q > 0) lines[productId] = q;
      else delete lines[productId];
      return { lines };
    }),
  load: (slot, lines, editing) => set({ slot, lines: { ...lines }, editing }),
  clear: () => set({ slot: null, lines: {}, editing: null }),
}));

// FR-CAT-09: the cart survives restarts and works offline (kept in the phone's database).
const CART_KEY = 'cart';
let saving: ReturnType<typeof setTimeout> | null = null;
useCart.subscribe((s) => {
  if (saving) clearTimeout(saving);
  saving = setTimeout(
    () =>
      void cachePut(CART_KEY, { slot: s.slot, lines: s.lines, editing: s.editing }).catch(
        () => undefined,
      ),
    300,
  );
});

/** Put the saved cart back at launch. */
export async function loadCart() {
  const row = await cacheGet<Pick<CartState, 'slot' | 'lines' | 'editing'>>(CART_KEY).catch(
    () => null,
  );
  if (row && !Object.keys(useCart.getState().lines).length) useCart.setState(row.value);
}
