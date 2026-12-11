# Zaujyn Shop — turning on online payments later

Today the shop takes **cash on delivery (COD)** only. Bank transfer, JazzCash,
Easypaisa and card are shown at checkout as greyed-out "Coming soon" options.

## What is already in place

- `shop_settings` has one flag per method: `bank_transfer_enabled`, `jazzcash_enabled`,
  `easypaisa_enabled`, `card_enabled` (all `false`).
- Logged-in staff **cannot** change these flags from the app (column grant). They
  can only be switched on with SQL by the developer, once the method really works.
- `shop_place_order` refuses any method whose flag is off, so a changed app
  cannot sneak an online order through.
- `shop_orders.payment_status` (`unpaid` / `paid` / `refunded`) and the
  `shop_payments` table record payments. Only the **service role** can write
  to `shop_payments`, so only server code (a webhook) can mark an order paid.

## What each method needs before switching it on

1. **A merchant account** with the provider (JazzCash, Easypaisa, or a card
   gateway such as a bank's payment gateway, PayFast, Safepay). They ask for
   business documents (CNIC, NTN, business bank account) and give a merchant ID
   and secret keys.
2. **Hosted checkout only.** The customer pays on the provider's own page or
   app. Zaujyn never sees or stores card numbers, so no PCI card-data handling
   is needed on our side.
3. **A Supabase Edge Function webhook**, e.g. `shop-payment-webhook`:
   - Keys are saved as Supabase secrets, never in the app or repository.
   - It **verifies the provider's signature/hash** on every call and rejects
     anything that doesn't match.
   - It checks the amount and order number against `shop_orders`.
   - It inserts a row into `shop_payments` (unique on provider + `provider_ref`,
     so a repeated webhook can't pay twice) and sets
     `shop_orders.payment_status = 'paid'`.
4. **A "start payment" Edge Function** that creates the provider's payment
   request for an order and returns the hosted checkout link to the app.
5. **Refunds**: done in the provider's portal; the webhook (or an owner action)
   then records `refunded`.
6. **Bank transfer** (simplest to add first): show the shop's bank details,
   let the customer upload a receipt (same flow as rishta plan receipts), and
   the owner marks it paid after checking the bank statement.

## Switching a method on

After the webhook is live and tested with the provider's sandbox:

```sql
update public.shop_settings set jazzcash_enabled = true;
```

The checkout button becomes active automatically.
