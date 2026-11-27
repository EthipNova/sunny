import type { MenuItem, Staff, Order, AppState } from "../types";

const IMG = {
  classic: "/images/classic-beef-burger-8c71a987-1795288851854.webp",
  double: "/images/double-cheeseburger-e7048554-1795288851691.webp",
  chicken: "/images/crispy-chicken-burger-51e73d99-1795288857013.webp",
  jalapeno: "/images/spicy-jalapeno-burger-c3bf7a1e-1795288857943.webp",
  veggie: "/images/veggie-black-bean-burger-6177f8eb-1795288862812.webp",
  bacon: "/images/bacon-bbq-burger-c3fa6384-1795288864000.webp",
  fries: "/images/golden-french-fries-ad35ced1-1795288868187.webp",
  shake: "/images/vanilla-milkshake-595f5fff-1795288869524.webp",
};

export const SEED_MENU: MenuItem[] = [
  { id: "m1", name: "Classic Beef Burger", category: "Burgers", price: 240, description: "Juicy beef patty with lettuce, tomato & secret sauce on a sesame bun", imageUrl: IMG.classic, available: true },
  { id: "m2", name: "Double Cheeseburger", category: "Burgers", price: 320, description: "Two beef patties with melted cheddar, pickles & special sauce", imageUrl: IMG.double, available: true },
  { id: "m3", name: "Crispy Chicken Burger", category: "Burgers", price: 280, description: "Golden fried chicken breast with mayo & fresh lettuce in a brioche bun", imageUrl: IMG.chicken, available: true },
  { id: "m4", name: "Spicy Jalapeño Burger", category: "Burgers", price: 300, description: "Beef patty with jalapeños, pepper jack & sriracha mayo", imageUrl: IMG.jalapeno, available: true },
  { id: "m5", name: "Veggie Black Bean Burger", category: "Burgers", price: 260, description: "House-made black bean patty with avocado & tomato", imageUrl: IMG.veggie, available: true },
  { id: "m6", name: "Bacon BBQ Burger", category: "Burgers", price: 420, description: "Smoky bacon, onion rings & BBQ glaze on a thick patty", imageUrl: IMG.bacon, available: true },
  { id: "m7", name: "Golden French Fries", category: "Sides", price: 120, description: "Crispy hand-cut fries with ketchup", imageUrl: IMG.fries, available: true },
  { id: "m8", name: "Vanilla Milkshake", category: "Sides", price: 180, description: "Thick & creamy vanilla shake topped with whipped cream", imageUrl: IMG.shake, available: true },
  { id: "m9", name: "Coca-Cola 500ml", category: "Drinks", price: 60, description: "Ice-cold Coca-Cola bottle", available: true },
  { id: "m10", name: "Ambo Water 500ml", category: "Drinks", price: 45, description: "Sparkling Ethiopian mineral water", available: true },
];

export const SEED_STAFF: Staff[] = [
  { id: "s1", name: "Abebe Kebede", role: "waiter", username: "waiter1", password: "pbkdf2:100000:7de194a187ffde0e25d49b90d79e841f:8c922224298fade7fe6a9ad9c0aa085b57713f7e7fec2dd581364c02baf99312", active: true, phone: "0911-234-567" },
  { id: "s2", name: "Sara Tesfaye", role: "waiter", username: "waiter2", password: "pbkdf2:100000:6f716991af640f7f1cba13d62367d2f2:eab37096d4d6c6c2081ea83b9ffaacd0bda312d911fb99be00ab23d6d2f3f58c", active: true, phone: "0912-345-678" },
  { id: "s3", name: "Dawit Alemu", role: "waiter", username: "waiter3", password: "pbkdf2:100000:b50e6bedae842dfbe5803d8ac1d52014:320e6e0e3795263a87a3f65ac9305d998b8171089aa373836391a2eb11631c7b", active: true, phone: "0913-456-789" },
  { id: "s4", name: "Hana Girma", role: "chef", username: "chef1", password: "pbkdf2:100000:d93fef9f2b96ce12580c3eb3583abcbe:f1c75813e3e0a18cc1a9ac4171d234301bbeb9b6e8a0cb0bff5a80b1b731183a", active: true, phone: "0914-567-890" },
  { id: "s5", name: "Yonas Bekele", role: "chef", username: "chef2", password: "pbkdf2:100000:a887229d003bae1a8f89f7ae4dc214df:fa0c87446af0ba0c08a19dbd1ab6fbf72aed413fbfa4413a65527e7203264c36", active: true, phone: "0915-678-901" },
  { id: "s6", name: "Meron Solomon", role: "cashier", username: "cashier1", password: "pbkdf2:100000:700d35f88cb8ca23acdb30d0109ff585:e49dff4f889052148c93f5ddd51b8ea9f2020c25f6eb92da309c7cd0ff88f61e", active: true, phone: "0916-789-012" },
  { id: "s7", name: "Kidus Haile", role: "admin", username: "admin", password: "pbkdf2:100000:8ca067b31dcefa29c9841d5d386fa477:2a089d4489034c77a358fc7a83a83dc5f6de17f936c0d045afb278290944b996", active: true, phone: "0917-890-123" },
];

function makeOrder(overrides: Partial<Order> & { id: string; table: number; waiterId: string; waiterName: string; items: Order["items"] }): Order {
  const total = overrides.items.reduce((s, i) => s + i.price * i.qty, 0);
  return {
    notes: "",
    total,
    status: "submitted",
    createdAt: Date.now(),
    statusTimes: {},
    bill: { status: "none" },
    payment: { status: "pending" },
    ...overrides,
  };
}

const now = Date.now();
const M = 60000;

export const SEED_ORDERS: Order[] = [
  makeOrder({
    id: "SB-1001", table: 3, waiterId: "s1", waiterName: "Abebe Kebede",
    items: [
      { menuItemId: "m1", name: "Classic Beef Burger", price: 240, qty: 2 },
      { menuItemId: "m7", name: "Golden French Fries", price: 120, qty: 1 },
      { menuItemId: "m9", name: "Coca-Cola 500ml", price: 60, qty: 2 },
    ],
    status: "preparing",
    createdAt: now - 18 * M,
    statusTimes: { submitted: now - 18 * M, received: now - 17 * M, accepted: now - 15 * M, preparing: now - 12 * M },
  }),
  makeOrder({
    id: "SB-1002", table: 7, waiterId: "s2", waiterName: "Sara Tesfaye",
    items: [
      { menuItemId: "m6", name: "Bacon BBQ Burger", price: 420, qty: 1 },
      { menuItemId: "m8", name: "Vanilla Milkshake", price: 180, qty: 1 },
    ],
    status: "ready",
    createdAt: now - 25 * M,
    statusTimes: { submitted: now - 25 * M, received: now - 24 * M, accepted: now - 22 * M, preparing: now - 18 * M, ready: now - 3 * M },
  }),
  makeOrder({
    id: "SB-1003", table: 1, waiterId: "s1", waiterName: "Abebe Kebede",
    items: [
      { menuItemId: "m2", name: "Double Cheeseburger", price: 320, qty: 1 },
      { menuItemId: "m7", name: "Golden French Fries", price: 120, qty: 1 },
      { menuItemId: "m10", name: "Ambo Water 500ml", price: 45, qty: 1 },
    ],
    notes: "No pickles please",
    status: "served",
    createdAt: now - 45 * M,
    statusTimes: { submitted: now - 45 * M, received: now - 44 * M, accepted: now - 42 * M, preparing: now - 38 * M, ready: now - 25 * M, served: now - 20 * M },
    bill: { status: "requested", requestedAt: now - 15 * M },
  }),
  makeOrder({
    id: "SB-1004", table: 5, waiterId: "s3", waiterName: "Dawit Alemu",
    items: [
      { menuItemId: "m3", name: "Crispy Chicken Burger", price: 280, qty: 2 },
      { menuItemId: "m9", name: "Coca-Cola 500ml", price: 60, qty: 2 },
    ],
    status: "completed",
    createdAt: now - 90 * M,
    statusTimes: { submitted: now - 90 * M, received: now - 89 * M, accepted: now - 87 * M, preparing: now - 82 * M, ready: now - 70 * M, served: now - 65 * M, completed: now - 50 * M },
    bill: { status: "approved", requestedAt: now - 60 * M, decidedAt: now - 55 * M },
    payment: { method: "cash", status: "paid", received: 700, change: 80, paidAt: now - 50 * M },
  }),
  makeOrder({
    id: "SB-1005", table: 9, waiterId: "s2", waiterName: "Sara Tesfaye",
    items: [
      { menuItemId: "m4", name: "Spicy Jalapeño Burger", price: 300, qty: 1 },
      { menuItemId: "m7", name: "Golden French Fries", price: 120, qty: 1 },
      { menuItemId: "m8", name: "Vanilla Milkshake", price: 180, qty: 1 },
    ],
    status: "submitted",
    createdAt: now - 2 * M,
    statusTimes: { submitted: now - 2 * M },
  }),
  // Historical completed orders for charts (past 7 days)
  makeOrder({
    id: "SB-0990", table: 2, waiterId: "s1", waiterName: "Abebe Kebede",
    items: [{ menuItemId: "m1", name: "Classic Beef Burger", price: 240, qty: 3 }, { menuItemId: "m7", name: "Golden French Fries", price: 120, qty: 2 }],
    status: "completed", createdAt: now - 1440 * M,
    statusTimes: { submitted: now - 1440 * M, completed: now - 1400 * M },
    bill: { status: "approved", requestedAt: now - 1420 * M, decidedAt: now - 1410 * M },
    payment: { method: "cash", status: "paid", received: 1000, change: 40, paidAt: now - 1400 * M },
  }),
  makeOrder({
    id: "SB-0991", table: 4, waiterId: "s2", waiterName: "Sara Tesfaye",
    items: [{ menuItemId: "m6", name: "Bacon BBQ Burger", price: 420, qty: 2 }, { menuItemId: "m9", name: "Coca-Cola 500ml", price: 60, qty: 2 }],
    status: "completed", createdAt: now - 1300 * M,
    statusTimes: { submitted: now - 1300 * M, completed: now - 1250 * M },
    bill: { status: "approved", requestedAt: now - 1270 * M, decidedAt: now - 1260 * M },
    payment: { method: "telebirr", status: "paid", reference: "TB-88421", paidAt: now - 1250 * M },
  }),
  makeOrder({
    id: "SB-0992", table: 6, waiterId: "s3", waiterName: "Dawit Alemu",
    items: [{ menuItemId: "m2", name: "Double Cheeseburger", price: 320, qty: 1 }, { menuItemId: "m8", name: "Vanilla Milkshake", price: 180, qty: 1 }],
    status: "completed", createdAt: now - 2880 * M,
    statusTimes: { submitted: now - 2880 * M, completed: now - 2830 * M },
    bill: { status: "approved", requestedAt: now - 2850 * M, decidedAt: now - 2840 * M },
    payment: { method: "cash", status: "paid", received: 500, change: 0, paidAt: now - 2830 * M },
  }),
  makeOrder({
    id: "SB-0993", table: 8, waiterId: "s1", waiterName: "Abebe Kebede",
    items: [{ menuItemId: "m5", name: "Veggie Black Bean Burger", price: 260, qty: 2 }, { menuItemId: "m10", name: "Ambo Water 500ml", price: 45, qty: 2 }],
    status: "completed", createdAt: now - 4320 * M,
    statusTimes: { submitted: now - 4320 * M, completed: now - 4270 * M },
    bill: { status: "approved", requestedAt: now - 4290 * M, decidedAt: now - 4280 * M },
    payment: { method: "cbe_birr", status: "paid", reference: "CBE-55210", paidAt: now - 4270 * M },
  }),
  makeOrder({
    id: "SB-0994", table: 11, waiterId: "s2", waiterName: "Sara Tesfaye",
    items: [{ menuItemId: "m3", name: "Crispy Chicken Burger", price: 280, qty: 3 }, { menuItemId: "m7", name: "Golden French Fries", price: 120, qty: 3 }],
    status: "completed", createdAt: now - 5760 * M,
    statusTimes: { submitted: now - 5760 * M, completed: now - 5700 * M },
    bill: { status: "approved", requestedAt: now - 5730 * M, decidedAt: now - 5720 * M },
    payment: { method: "cash", status: "paid", received: 1250, change: 50, paidAt: now - 5700 * M },
  }),
  makeOrder({
    id: "SB-0995", table: 10, waiterId: "s3", waiterName: "Dawit Alemu",
    items: [{ menuItemId: "m1", name: "Classic Beef Burger", price: 240, qty: 1 }, { menuItemId: "m4", name: "Spicy Jalapeño Burger", price: 300, qty: 1 }, { menuItemId: "m9", name: "Coca-Cola 500ml", price: 60, qty: 2 }],
    status: "completed", createdAt: now - 7200 * M,
    statusTimes: { submitted: now - 7200 * M, completed: now - 7140 * M },
    bill: { status: "approved", requestedAt: now - 7160 * M, decidedAt: now - 7150 * M },
    payment: { method: "telebirr", status: "paid", reference: "TB-99102", paidAt: now - 7140 * M },
  }),
];

export const SEED_STATE: AppState = {
  menu: SEED_MENU,
  staff: SEED_STAFF,
  orders: SEED_ORDERS,
  nextOrderNum: 6,
  version: 0,
};
