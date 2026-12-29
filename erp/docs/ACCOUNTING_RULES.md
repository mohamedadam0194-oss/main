# Accounting rules

Status: **proposed**. This is what the code does today. Finance has not approved it. Items marked ◆ need the accountant's decision.

## Money and rates

- Ledger currency: EGP ◆. Transaction currencies: EGP and USD.
- Rates mean `1 USD = X EGP`, up to eight decimals. Conversion rounds to two decimals, half away from zero ◆.
- Splits (payments over invoices, landed cost over products) always add up to the exact total.
- Business dates follow Africa/Cairo.
- A USD posting uses the newest **approved accounting rate** on or before its date. It is refused when there is none, or when the newest one is older than 3 days (setting) ◆.
- A rate is entered by one person and approved by another. A decided rate is never edited; enter a new one.
- Bank, supplier and customer rates are stored for reference and never used for posting.

## Entries

| Event | Debit | Credit |
|---|---|---|
| Goods receipt | 1170 Inventory | 2160 Goods received not invoiced |
| Supplier bill | 2160, 1210 Recoverable taxes | 2110 / 2120 Payables |
| Rate moved between receipt and bill | 7210 loss, or | 7110 gain ◆ |
| Landed cost, units in stock | 1170 Inventory | Bank, cash or payables |
| Landed cost, units already sold | 5100 Product costs | Bank, cash or payables |
| Delivery | 5100 Product costs | 1170 Inventory |
| Customer invoice | 1150 / 1160 Receivables | 4100–4500 Revenue, 2140 VAT payable |
| Customer receipt | Bank or cash | Receivables at the invoice's carrying value; difference to 7110 / 7210 |
| Supplier payment | Payables at the bill's carrying value | Bank or cash; difference to 7110 / 7210 |
| Bank fee | 7300 Bank charges | Bank |
| Currency exchange | Receiving account | Paying account; difference to 7110 / 7210; fee to 7400 |
| Stock count difference | 1170 or 5500 Inventory adjustments | 5500 or 1170 |
| Expense | 6xxx | Bank or cash |

Quotations, orders and approvals post nothing.

## Settlement

- A payment can settle a document in the other currency. The actual amounts give the executed rate. If it is more than 5% (setting) from the approved rate, the payment is refused as a likely typing error ◆.
- A partial payment releases the same share of the carrying value; the last payment releases whatever is left, so no balance remains.
- One payment covers one customer or supplier and one document currency. It cannot exceed what is open. Advances are not built.
- USD leaving a USD bank account is valued at the approved rate of the day, not at the account's average carrying value ◆. The account's book value is corrected by revaluation.

## Revaluation ◆

1. Finance prepares it. Nothing is posted.
2. Another person posts it. It is refused if balances or the rate changed since the preview.
3. USD cash, bank, receivables and payables move to the closing rate, to 7120 (gain) or 7220 (loss).
4. The entry reverses the next day, so the later settlement recognises the whole difference once.

The next period must be open, because of the reversal. Stock, goods received not invoiced (carried in EGP ◆), revenue and costs are not revalued.

## Stock

- Perpetual stock at weighted average cost per product across the company ◆. FIFO is not built.
- Stock cannot go negative, per warehouse and after reservations of other orders.
- A supplier bill must match the order price and the received quantity exactly ◆.

## Controls

- Closed periods refuse postings. A reversal is dated on or after the original entry.
- Manual journals cannot touch receivables, payables, inventory or goods received not invoiced.
- Bank and cash accounts cannot go below zero ◆ (no overdrafts).
- Waiting for a second person: rates, purchase orders, supplier payments, revaluation.
- **Not** waiting for a second person ◆: expenses, currency exchange, and landed cost paid directly from a bank account.
- An order below the minimum margin (0%, setting) or above the credit limit needs a sales manager.

## Tax ◆

No tax rate is built in. Finance creates tax codes with rates from the accountant. There is no VAT return and no withholding tax.

E-invoices to the Egyptian Tax Authority (ETA) are made from posted invoices and never change the ledger:

- Each tax code needs an ETA type (V001 to V010) ◆. An invoice without a tax code cannot be reported; exempt sales need a 0% code.
- Amounts in the e-invoice have up to five decimals, as the ETA calculates them. The books round each line to a piastre, so totals can differ by that rounding. A larger difference is refused.
- A USD invoice reports the exchange rate it was posted at, rounded to five decimals. The ETA describes this as the bank rate on the day of invoicing, while the ERP also accepts an approved rate up to 3 days old ◆.
- An invoice the ETA holds cannot be reversed in the ERP until the ETA shows its e-invoice as cancelled. After the ETA's cancellation period a credit note is needed, which is not built.

## USD management view

Income and expenses use the approved rate of each day; assets and liabilities use the closing rate; the remainder is shown as a translation difference. It is not an official statement ◆.

## Worked examples covered by tests

| Example | Result |
|---|---|
| 100 locks at USD 100 (rate 50), EGP 50,000 landed cost, 40 sold at EGP 8,000, supplier settled at 52 | Unit cost 5,500 · revenue 320,000 · cost 220,000 · gross profit 100,000 (31.25%) · FX loss 20,000 · profit 80,000 · 60 units at 330,000 · customer owes 120,000 |
| USD 5,000 invoice at 50, USD 2,000 collected at 52, revalued at 51 | Received 104,000 · realised gain 4,000 · USD 3,000 open at 150,000, revalued to 153,000 · unrealised gain 3,000 |

## Decisions needed from the accountant

Every ◆ above, the chart of accounts, fiscal year, opening balances, taxes, revenue recognition for projects, and treatment of advances.
