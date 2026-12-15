# Going live

How to put the till online for a real restaurant. About fifteen minutes, all in a web browser, with no code to change.

The public demo and a real restaurant run the same code. What makes a site the demo is one setting, `NEXT_PUBLIC_DEMO`. **Leave it out for a real restaurant.**

## 1. Put it online

1. Sign in to [Vercel](https://vercel.com) and choose **Add New, Project**.
2. Pick this repository and press **Deploy**. Do not add the `NEXT_PUBLIC_DEMO` setting.

Use a separate project for each restaurant business, not the one the demo runs on. Vercel's free plan is for personal use, so a trading restaurant needs the Pro plan.

## 2. Add the database

This is what links tills, tablets and phones, and what guest ordering runs on.

1. In the project, open **Storage**, then **Create Database**, and choose **Turso**.
2. Choose the region **Dublin, Ireland (dub1)** and the **Starter** plan, which is free. The site itself runs in Dublin, so the two are side by side.
3. Connect it to the project for **Production**. Vercel fills in `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`.

The tables inside it are made the first time the site is used.

## 3. Switch on the AI helpers (optional)

For spoken and typed orders, and for reading a menu. Everything else works without them.

1. Make a key at [console.groq.com](https://console.groq.com). The free plan allows 100 requests a day for each model, which a busy restaurant will pass, so use the paid plan.
2. In the project, open **Settings, Environment Variables** and add it as `GROQ_API_KEY`.

## 4. Add the web address

Under **Settings, Domains**, add the address you want, such as `till.yourrestaurant.co.uk`. Do this **before** printing codes for the tables, because the address is part of each code.

## 5. Check it

Deploy once more so the settings take effect (**Deployments**, the newest one, **Redeploy**), then open `/api/health` on your address. You want to see:

```json
{ "ok": true, "linkingAndGuestOrdering": "on", "ai": "on", "mode": "real restaurant" }
```

The same address suits an uptime monitor.

## 6. Set up the restaurant

Open the site on the main till and answer the four questions. Then go through the "Get started" list. Before the first service, with the owner:

- **Keep the recovery code somewhere safe**, off the premises too.
- **Check the allergens on every dish.** Reading a menu only fills in those the menu's own text names. Guests with allergies rely on this list.
- **Check VAT.** Set the VAT number in Setup, Business and tax, and the right rate for cold takeaway food. Ask the accountant if unsure.
- **Give each person their own PIN**, so tips, discounts and refunds are recorded against the right name.
- **Print a test bill and a test kitchen slip.** Printing uses the browser's print window. Set the receipt printer as the default, with 80mm paper and no margins.
- **Tap the kitchen screen once after opening it.** Browsers only allow sound after a touch.
- **Send one test order from a guest's phone**, then void it.

## What it does not do

- **Card payments.** The till records that a bill was paid by card. The amount is still typed into the card machine.
- **Online payment** by guests.
- **Cash drawers** that open by themselves.

## Looking after it

- **Updates:** a change pushed to the repository goes live by itself. Tills pick it up when they are idle, never during service.
- **Problems:** when a screen fails, the reason is in the project's **Logs** on Vercel, on a line starting with `[screen]`. It never holds order or guest details.
- **Records:** every closed day stays in the database and can be opened and exported from Reports. HMRC asks for VAT records to be kept for six years, and tips records for three.
- **Guests' details:** names and phone numbers drop off bills after two weeks of trading, and out of the database soon after. The guest list itself, under Orders, Guests, stays until you delete someone from it, which you can do whenever a guest asks.
- **A lost or stolen device:** Setup, Devices, then Remove. It is signed out and emptied straight away, or as soon as it is next online.
