# POS

A till for restaurants, cafes and bars that anyone can pick up on their first shift.

Every screen does one job, in plain words. There are no icons to decode and no menus hidden inside menus. A new member of staff can take an order, send it to the kitchen and take payment without being shown how.

**Try it:** [restaurant-pos-lilac-gamma.vercel.app](https://restaurant-pos-lilac-gamma.vercel.app). Tap **Manager**, **Server** or **Kitchen** to see it as they do, or **Customer** to order from a table as a guest would on their own phone. The demo is a small London bistro, partway through an evening, with tables seated, food cooking, bookings due and guests ordering from their phones. **What to try**, at the top of the screen, takes you straight to each thing it can do. Press anything: the demo starts afresh each day.

![The order screen: menu in the middle, the ticket for table 7 on the right with a nut allergy shown](docs/order.png)

---

## What it does

### Taking orders

- Tap a dish to add it. Dishes with choices (how a steak is cooked, milk for a coffee) ask for them first, and a dish missing a required choice cannot go to the kitchen.
- Eat in, takeaway or delivery. For takeaway and delivery, set a "ready by" time that the kitchen sees.
- Search the menu by typing. Press `/` on a keyboard to jump to the search box.
- Popular dishes are gathered in one place, worked out from what actually sells.
- One too many? Plus and minus sit on the dish itself until it is sent. Remove something by mistake and Undo is right there.
- Already sent? Void, move or give away just one of three, and the kitchen and the bill both follow.
- **Quick order** (when AI is on): type, paste or say an order, such as "two fish and chips, one no peas, and a cola, collection at 7:30 for Dan". The till reads it into lines, with the name, phone number and time. Staff check it before anything is added.

### Allergies

- Write an allergy on the order ("nut allergy") and the till warns before adding any dish that contains it.
- The warning stays visible on the ticket, the kitchen screen and the printed kitchen slip, however the dish was added.
- The 14 allergens that UK law requires are recorded for each dish.

### Guests order from their own phone

- Guests scan the code on their table, choose, and send. The order is on the till, and the sound plays, within a second. There is nothing to install and no account to make.
- The same for collection: put the code in the window or the link on your website, and the guest picks a time and follows the order until it is ready.
- Staff check each order with one tap before it is cooked, or you can let orders go straight to the kitchen. An order with an allergy always waits for staff.
- Guests can call someone over, ask for the bill, or order the same round again in a tap.
- Sold out on the till means sold out on the guest's phone, at once. Prices and choices are always the till's own.
- Guests pay staff as they do now. There is no online payment yet.
- Print a code for every table, or a poster for collection, from Setup.

<img src="docs/guest.png" width="300" alt="The menu on a guest's phone, at table 5">

### The kitchen

- A kitchen screen shows each order as a ticket, oldest first, with a timer that marks it when it runs late.
- Each station (Kitchen, Bar, or your own) sees only its own work if it wants to.
- **Courses:** starters go first. Mains wait in "Coming up" until the server taps "Start mains". Coursing can be switched off.
- Run out of something? The kitchen marks it sold out on its own screen, and it is off every till and every guest's phone at once.
- The server sees "Ready at Kitchen" on the table and taps Served when the food is out. A slip can be undone.
- A soft chime sounds when a new ticket arrives. The kitchen screen never locks itself.
- Tickets can be printed on a kitchen printer.

### Tables and bookings

- The floor plan shows every table at a glance: free, seated, food in the kitchen, ready at the bar, or bill printed.
- Seat a table, move dishes between tables, or join two tables onto one bill.
- Bookings for any day, and a waitlist for walk-ins with the wait you quoted. Seat a booking at its table with one tap. Mark no-shows.
- Guests are remembered by phone number, with their visits, what they spent and any allergy, so a regular's allergy comes up on its own.

### Payment

- Pay the whole bill, split it equally between everyone at the table, or let each guest pay for what they had, down to one of two colas.
- Cash (with change worked out and quick amounts), card, UPI or other. The till records how each bill was paid; it does not connect to a card reader yet.
- Tips, with preset amounts.
- Discounts, free dishes and voids, each with a reason. Voids, free dishes and discounts above a set size need a manager's PIN.
- Voids, refunds and closing the day are held rather than tapped: the button fills, and letting go early does nothing. A stray finger cannot undo an evening's work.
- Refunds from the order history.
- Printed bills and receipts, sized for standard 80mm receipt paper.

### End of day

- Reports open on one figure: the money taken, with sales by hour and the best sellers under it. Everything else is one tap away: VAT, payments and the cash drawer, every dish sold, each person's sales, tips and hours, and every discount, void and refund.
- Cash drawer: opening float, money paid in and out (with reasons), and what the drawer should hold.
- Close the day with a blind count: staff count the drawer before they see what it should hold. Type the total, or how many there are of each note and coin and it is added up for you.
- Print the day so far (an X report) at any time, and a Z report at close. Export orders, items and staff hours as spreadsheet (CSV) files.

![The report for the day: money taken, how it was paid, sales by hour and best sellers](docs/reports.png)

### Staff

- Everyone signs in with their own 4-digit PIN. Managers see everything; servers see orders, tables and the kitchen; kitchen staff see only the kitchen.
- Clock in and out from the lock screen. Hours and staff cost appear in the day's report, where a manager can put right a time someone forgot.
- The till can lock itself after a few idle minutes, so the next person signs in as themselves.

---

## Made for the UK, ready for elsewhere

The UK settings are on from the start:

- Prices include 20% VAT, and the bill shows the VAT included.
- A 12.5% discretionary service charge for eat-in, which staff can remove from any bill. It sits outside VAT, as a genuinely optional charge does.
- Separate VAT rates for takeaway, set per category, for cold food that is zero-rated.
- Tips and service charge are recorded per member of staff. The Employment (Allocation of Tips) Act 2023 asks for records kept for three years.
- The 14 allergens.

Choose another country in Setup and the till switches to its rules: **India** (GST added on top and split into CGST and SGST, bills rounded to the rupee, UPI payment by QR code), the **United States**, **Germany**, the **United Arab Emirates**, **Singapore**, **Japan** and **Australia**. Every rate can be changed afterwards. Bills already closed keep the tax they were charged.

---

## Use it anywhere

- **On a phone:** the whole till works on a phone screen, and nothing scrolls sideways. The screens and the parts of the menu wait in a sidebar that opens with a tap and swipes away. The ticket folds into a bar at the bottom and opens when you need it.
- **On a tablet:** at the counter, or on a wall for the kitchen. It works either way up.
- **On a computer:** the extra room is put to use. The floor has its bookings beside it, and an order opens next to the list it came from. A dark screen is there for a dim room.
- **All of them together:** link as many as you like. A dish sent from a waiter's phone is on the kitchen screen in a blink, and two people can work on the same table without getting in each other's way.
- **Without internet:** service carries on. Each device keeps taking orders and catches up by itself when the connection is back. Nothing is lost and nothing is counted twice.
- Install it from the browser to open it like an app. New versions arrive by themselves, never in the middle of service.

![The floor plan: which tables are free, seated, waiting for help or ready to pay](docs/tables.png)

## Ready in five minutes

1. Open your till's address on any device and answer four questions: the restaurant's name, yours with a PIN, how many tables, and the menu. Paste your menu from your website or a document and it is read for you, or start from an example.
2. Write down the recovery code. It gets you back in if every device is lost.
3. On the next device, scan the code the till shows you. That is all linking takes.

A short list, "Get started", shows what is left to do and goes away when it is done.

## AI, only where it helps

AI does two jobs, and staff check its work both times:

- **Quick order** reads typed, pasted or spoken orders into ticket lines.
- **Menu import** reads a menu pasted from a website, PDF or document into categories, dishes and prices. Allergens are only filled in where the menu text itself names them.

Without AI, everything else works as normal and menu import still reads simple lists with prices.

---

## Using it in your restaurant

The public address is a demonstration. It cannot be set up for a real restaurant, and it clears itself daily. A till of your own comes with its own address, its own database and your menu loaded.

All rights reserved. The code is not licensed for use, copying or hosting without written permission.
