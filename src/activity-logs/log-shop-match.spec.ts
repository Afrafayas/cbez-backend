import { matchLogToShop } from './log-shop-match';

// Bug #38: a log belongs to a shop only on exact evidence (ID, or exact quoted shop name).
describe('matchLogToShop', () => {
  const SHOP_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const SHOP_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const PA1 = 'a1a1a1a1a1a1a1a1a1a1a1a1';
  const PB1 = 'b1b1b1b1b1b1b1b1b1b1b1b1';
  const shopA = { id: SHOP_A, name: 'Mobile', products: [{ id: PA1, name: 'iPhone 15' }] };

  it('matches its own product by ID', () => {
    const m = matchLogToShop(`Clicked on product "iPhone 15" (ID: ${PA1}, Price: ₹1) listed by "Mobile"`, shopA);
    expect(m).toEqual({ relevant: true, product: shopA.products[0] });
  });

  it('rejects another shop\'s product whose name contains its product name', () => {
    expect(matchLogToShop(`Clicked on product "iPhone 15 Pro" (ID: ${PB1}, Price: ₹1) listed by "Mobile World"`, shopA).relevant).toBe(false);
    expect(matchLogToShop('WhatsApp clicked for product: "iPhone 15 Pro" (Shop: "Mobile World"). Customer: R (9876543210)', shopA).relevant).toBe(false);
  });

  it('rejects another shop whose name contains its shop name', () => {
    expect(matchLogToShop('Location & Directions clicked for shop: "Mobile World" (Address: x, City: y)', shopA).relevant).toBe(false);
  });

  it('an ID pointing to another shop wins over a matching shop name', () => {
    expect(matchLogToShop(`Clicked on shop "Mobile" (ID: ${SHOP_B})`, shopA).relevant).toBe(false);
  });

  it('matches by shop ID, with exact product name', () => {
    const m = matchLogToShop(`WhatsApp clicked for product: "iPhone 15" (Shop: "Mobile", Shop ID: ${SHOP_A}). Customer: A (9123456780)`, shopA);
    expect(m).toEqual({ relevant: true, product: shopA.products[0] });
  });

  it('matches older logs without IDs only by exact shop name (case-insensitive)', () => {
    expect(matchLogToShop('Location & Directions clicked for shop: "mobile" (Address: x)', shopA)).toEqual({ relevant: true, product: null });
    const m = matchLogToShop('Call button clicked for product: "iPhone 15" (Shop: "Mobile", Phone: 1)', shopA);
    expect(m).toEqual({ relevant: true, product: shopA.products[0] });
  });

  it('does not match a log with no shop evidence', () => {
    expect(matchLogToShop('Logged in via WhatsApp OTP (customer)', shopA).relevant).toBe(false);
    expect(matchLogToShop(null, shopA).relevant).toBe(false);
    expect(matchLogToShop('Phone Call about iPhone 15 at Mobile', shopA).relevant).toBe(false);
  });
});
