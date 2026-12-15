# POS

A till for restaurants, cafes and bars that anyone can pick up on their first shift.

Every screen does one job, in plain words. There are no icons to decode and no menus hidden inside menus. A new member of staff can take an order, send it to the kitchen and take payment without being shown how.

**Try it:** [restaurant-pos-lilac-gamma.vercel.app](https://restaurant-pos-lilac-gamma.vercel.app). Sign in with a demo PIN: **1234** (manager), **1111** (server) or **0000** (kitchen). The demo is a small London bistro, partway through an evening, with tables seated, food cooking and bookings due.

---

## What it does

### Taking orders

- Tap a dish to add it. Dishes with choices (how a steak is cooked, milk for a coffee) ask for them first, and a dish missing a required choice cannot go to the kitchen.
- Eat in, takeaway or delivery. For takeaway and delivery, set a "ready by" time that the kitchen sees.
- Search the menu by typing. Press `/` on a keyboard to jump to the search box.
- Popular dishes are gathered in one place, worked out from what actually sells.
- Remove something by mistake? Undo is right there.
- **Quick order** (when AI is on): type, paste or say an order, such as "two fish and chips, one no peas, and a cola, collection at 7:30 for Dan". The till reads it into lines, with the name, phone number and time. Staff check it before anything is added.

### Allergies

- Write an allergy on the order ("nut allergy") and the till warns before adding any dish that contains it.
- The warning stays visible on the ticket, the kitchen screen and the printed kitchen slip, however the dish was added.
- The 14 allergens that UK law requires are recorded for each dish.

### The kitchen

- A kitchen screen shows each order as a ticket, oldest first, with a timer that marks it when it runs late.
- Each station (Kitchen, Bar, or your own) sees only its own work if it wants to.
- **Courses:** starters go first. Mains wait in "Coming up" until the server taps "Start mains". Coursing can be switched off.
- A soft chime sounds when a new ticket arrives. The kitchen screen never locks itself.
- Tickets can be printed on a kitchen printer.

### Tables and bookings

- The floor plan shows every table at a glance: free, seated, food in the kitchen, ready at the bar, or bill printed.
- Seat a table, move dishes between tables, or join two tables onto one bill.
- Bookings for any day, and a waitlist for walk-ins with the wait you quoted. Seat a booking with one tap. Mark no-shows.
- Guests are remembered by phone number, with their visits, what they spent and any allergy, so a regular's allergy comes up on its own.

### Payment

- Pay the whole bill, split it equally, or let each guest pay for their own dishes.
- Cash (with change worked out and quick amounts), card, UPI or other. The till records how each bill was paid; it does not connect to a card reader yet.
- Tips, with preset amounts.
- Discounts, free dishes and voids, each with a reason. Voids, free dishes and discounts above a set size need a manager's PIN.
- Refunds from the order history.
- Printed bills and receipts, sized for standard 80mm receipt paper.

### End of day

- Reports for the day: sales, VAT, service charge, tips, payments, best sellers, sales by hour and by category, staff, and every discount, void and refund.
- Cash drawer: opening float, money paid in and out (with reasons), and what the drawer should hold.
- Close the day with a blind count: staff count the drawer before they see what it should hold.
- Print an X report during the day and a Z report at close. Export orders, items and staff hours as spreadsheet (CSV) files.

### Staff

- Everyone signs in with their own 4-digit PIN. Managers see everything; servers see orders, tables and the kitchen; kitchen staff see only the kitchen.
- Clock in and out from the lock screen. Hours and staff cost appear in the day's report.
- The till can lock itself after a few idle minutes, so the next person signs in as themselves.

---

## Made for the UK, ready for elsewhere

The UK settings are on from the start:

- Prices include 20% VAT, and the bill shows the VAT included.
- A 12.5% discretionary service charge for eat-in, which staff can remove from any bill. It sits outside VAT, as a genuinely optional charge does.
- Separate VAT rates for takeaway, set per category, for cold food that is zero-rated.
- Tips and service charge are recorded per member of staff. The Employment (Allocation of Tips) Act 2023 asks for records kept for three years.
- The 14 allergens.

One tap switches to settings for **India** (GST added on top and split into CGST and SGST, bills rounded to the rupee, UPI payment by QR code), the **United States**, **Germany**, the **United Arab Emirates**, **Singapore**, **Japan** or **Australia**. Every rate can be changed afterwards. Bills already closed keep the tax they were charged.

---

## Use it anywhere

- **On a phone:** the whole till works on a phone screen. The ticket folds into a bar at the bottom and opens full screen when you need it.
- **On a tablet or a computer:** at the counter, on a wall for the kitchen, or in the office for reports.
- **Without internet:** everything is kept on the device, so service carries on if the connection drops. Install it from the browser to open it like an app.
- **Several windows on one device** stay in step, for example the till and the kitchen screen side by side. Keeping several separate devices in step needs the server version, which is not part of this prototype yet.

## AI, only where it helps

AI does two jobs, and staff check its work both times:

- **Quick order** reads typed, pasted or spoken orders into ticket lines.
- **Menu import** reads a menu pasted from a website, PDF or document into categories, dishes and prices. Allergens are only filled in where the menu text itself names them.

Without AI, everything else works as normal and menu import still reads simple lists with prices.

---

## Setting it up

For whoever hosts it.

1. Requires Node.js 20 or later.
2. `npm install`, then `npm run dev` and open `http://localhost:3000`. `npm run build` and `npm start` run the production build.
3. To switch on the AI helpers, set `GROQ_API_KEY` on the server (see `.env.example`). `GROQ_MODEL` is optional and defaults to `openai/gpt-oss-120b`. The key stays on the server and is never sent to the browser.
4. To reset the demo restaurant, go to Setup, This device, then Reset demo data.

Built with Next.js and React.
