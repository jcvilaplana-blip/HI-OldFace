/**
 * Comida a domicilio: dirección elegida y carrito (de un solo restaurante), guardados en el móvil y ligados a la cuenta.
 * Los precios del carrito son orientativos: el total que vale es el que calcula el servidor antes de pedir.
 *
 * Línea del carrito: { key, productId, name, photo, qty, unit, options: [{ id, name, price }], note }
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

const EMPTY = { restaurant: null, items: [], type: 'delivery' };
const keyOf = (it) => [it.productId, ...it.options.map(o => o.id).sort((a, b) => a - b), it.note || ''].join('|');

export const useDeliveryStore = create(persist((set, get) => ({
  userId: null,
  addressId: null,
  ...EMPTY,

  /** Si ha entrado otra cuenta, no se le enseña el carrito de la anterior */
  bind: (userId) => { if (get().userId !== userId) set({ userId, addressId: null, ...EMPTY }); },
  setAddress: (addressId) => set({ addressId }),
  setType: (type) => set({ type }),

  /** restaurant: { id, name }. Si el carrito era de otro restaurante, se vacía (la app pregunta antes) */
  add: (restaurant, item) => set(s => {
    const same = s.restaurant?.id === restaurant.id, items = same ? [...s.items] : [], key = keyOf(item);
    const i = items.findIndex(x => x.key === key);
    if (i >= 0) items[i] = { ...items[i], ...item, key, qty: Math.min(20, items[i].qty + item.qty) };
    else items.push({ ...item, key });
    return { restaurant: { id: restaurant.id, name: restaurant.name }, items, type: same ? s.type : 'delivery' };
  }),
  setQty: (key, qty) => set(s => {
    const items = qty > 0 ? s.items.map(x => (x.key === key ? { ...x, qty: Math.min(20, qty) } : x)) : s.items.filter(x => x.key !== key);
    return items.length ? { items } : EMPTY;
  }),
  /** Repetir un pedido: se sustituye el carrito entero */
  replace: (restaurant, items, type) => set({ restaurant, type, items: items.map(x => ({ ...x, key: keyOf(x) })) }),
  clear: () => set(EMPTY),
}), {
  name: 'oldface-delivery',
  partialize: ({ userId, addressId, restaurant, items, type }) => ({ userId, addressId, restaurant, items, type }),
}));
