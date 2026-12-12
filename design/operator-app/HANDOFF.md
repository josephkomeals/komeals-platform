# Operator App Mockup – handoff

Mockup of a shop-floor operator app that works alongside Katana MRP. Four screens, stored as Design-canvas files in `project/`.

## How to load this in another Claude account
1. Upload this zip (or the `project/` folder plus this file) in a new chat or Claude Code session.
2. Say: "Recreate this design canvas from these files: publish project/canvas.json and every project/*.dc.html as a new Design artifact, unchanged. Then read HANDOFF.md for context."
3. To work against live data, connect the Katana connector in the new account.

## Screens
1. **Assign jobs (Main.dc.html)** – supervisor board. Unassigned MO operations from Katana on the left, one column per operator with shift load (of 8h). Tap a job, then "Assign here". This writes the operator back to the Katana operation.
2. **Operator tablet (Operator.dc.html)** – shows only that operator's task.
   - Timer with Pause, which asks for a reason (Break, Waiting on ingredients, Kashrut check, Equipment, Helping another job).
   - Recipe with per-ingredient unit buttons (kitchen unit shown large, Katana amount in small text).
   - **Per-unit column**: Katana BOM ÷ order quantity, e.g. "per roll" for made-per-each products and "per qt / per lb / per kg" for batch products. Total for the order shown next to it.
   - **"Done as recipe"** closes the job in one tap (the 99% case). "Used different amounts" lets the operator edit quantities first.
   - **Print labels**: pick label types plus copies, then print.
   - Decided: no Katana-units switch, and no list of the order's other operations.
3. **Time log (TimeLog.dc.html)** – start, end, paused time with reasons, and actual vs planned per operation. Auto-flags missing or broken times (timer left running, done with no start, no operator, more than 50% over plan). "Fix time" corrects the time and sends it to Katana, with an audit log.
4. **Item units (Units.dc.html)** – unlimited units per item beyond Katana's 2. Each unit is a conversion to the Katana base unit, with its type (standard, item density for lb↔cup, or custom like "scoop"). Per unit: show to operators on/off, and pick the operator default.

## Data used
- **Real (from Katana):** operators (Station 1, Chef, Rabbi, Dispatch Table, Driver 1, Outgoing orders), items and BOMs (Apple Strudel Roll, Beef Gravy Sauce, etc.).
- **Sample:** MO numbers, times and statuses.
- **Needs checking:** the cup, tbsp and tsp densities are typical values, not your kitchen's real ones.

## Open questions
- What exactly is "missing times" in Katana: start/end/pause timestamps, or something else?
- Should only actual time go back to Katana, or also produced and consumed quantities?
- Operator login: shared station tablet with a PIN, or personal phones?
- Default display unit per item, per recipe, or per station?
- Are the warehouse operators (Driver 1, Outgoing orders) in scope?
- Label types, sizes and printers. Should copies default to the order quantity?
- Should the per-unit amount be hidden when it's very small on batch jobs?
