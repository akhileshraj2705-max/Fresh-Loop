# FreshLoop · TECHgium prototype

## Launch for the college review on 19 December

Open dist/index.html in Edge or Chrome. The prototype works offline and needs no installation, account, or API key. Keep the three application files in dist together. Data is saved in the browser for this workspace. Use the same browser profile and file location throughout the demo.

Open Demo guide → Reset demo data before rehearsal or the live presentation if you want the same starting numbers. Reset replaces the local workspace. The initial stock uses expiry dates relative to the day the demo data is created. You can also change the analysis date in Demo guide to see how expiry risk changes.

## Three-minute demonstration

1. Open Overview. Show units on hand, expiry risk, pending decisions, and incoming orders. The green bars show stock and the amber segments show forecast risk.
2. Open Inventory. Velachery has 100 milk packets in two batches. Batch B101 has 20 packets expiring tomorrow. Adyar has 10 packets on hand.
3. Open Agent workspace. Select Velachery · Milk 500 ml. The daily sales chart shows a 30-packet average. About 8 packets from B101 are expected to sell and 12 are at risk. A 10% markdown estimates 6 extra sales at ₹27, giving ₹162 of recovered value. Moving 20 packets to Adyar saves an estimated 12 at-risk units. The value of those 12 units is ₹360, minus ₹150 for transport, giving ₹210.
4. Open Decisions. Adyar’s initial order suggestion is 60. The orchestrator shows a conditional order of 40 if the transfer goes ahead. Approve the 20-packet transfer. Adyar now has 30 on hand and the 40-packet order is actionable.
5. Approve the order. Show Inventory → Incoming orders. It stays incoming until staff click Receive stock and enter the delivery batch and expiry. Open Activity log to show the manager’s decisions.
6. Demonstrate a manual stock entry after the seeded scenario so the new batch does not change the opening figures.

## How staff tell the app there are 50 packets

- For an existing product, click Add stock. Select the store and Milk 500 ml.
- If all packets have the same batch number and expiry, enter that batch number, 50 in Units in this batch, and the expiry date. Click Save stock and find the row under Inventory.
- If 20 expire tomorrow and 30 expire in five days, save two batches with their respective quantities and expiry dates. Inventory adds the quantities together for store totals.
- To correct an existing count, click Edit count next to the batch and enter the current physical count. To register a different delivery, add the new batch separately.
- If a product is missing, use Inventory → Add product. Enter its name, category, unit cost, selling price and safety stock, then add the batch.
- Use Inventory → Enter sales. Select the same store and product, and enter the last one to seven daily sales counts, oldest first. Use 0 for a day with zero sales. The optional multiplier lets staff model expected changes such as a festival. Record existing purchase orders in Incoming orders.

## Explain what happens after Save

Stock batches + recent sales → five agents → orchestrator → manager decision → simulated stock or order update → activity log

1. **Demand** averages up to seven daily counts and applies the optional staff-entered multiplier. The confidence indicator combines history length and day-to-day variation. It is a heuristic.
2. **Freshness** estimates how much can sell before each batch expires. Where newer stock competes for sales, the default assumes a smaller share of demand goes to near-expiry batches. The chart and inventory show estimated units at risk. A product with no sales history shows unknown risk for unexpired batches.
3. **Replenishment** starts with the daily forecast plus safety stock, subtracts predicted sellable stock and incoming orders, and holds new orders when a batch has high expiry risk.
4. **Markdown** checks discount tiers against the cap and minimum rupee margin. Estimated extra sales use a configurable response assumption.
5. **Transfer** checks receiving demand, sender stock, time until expiry, route distance, and transport cost.
6. **Orchestrator** compares estimated incremental recovery against doing nothing and keeps conflicting actions from using the same stock. It previews the destination order after a proposed transfer and recalculates after the manager acts.
7. **Manager** approves, changes the quantity within the feasible limit, or rejects with a reason. The prototype records the result. Approving an order creates a simulated incoming record. Receiving it moves the received quantity to stock on hand.

## What to say in judging

- The five agents are independent decision functions and one orchestrator combines their outputs. A manager remains in charge.
- The demonstration uses two simulated stores and a moving-average model with editable rules. The browser implements the application and stores the data locally. The PDF’s Python, SQLite, LightGBM, and live POS path remains a possible future implementation.
- The sample outcome is a model estimate. To measure performance, replay the same dated sales and inventory data under a historical-average baseline, a fixed-rules baseline, and the multi-agent policy. Compare expired units, stock-outs and excess inventory.
