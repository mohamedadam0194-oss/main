# Database schema (Cloud Firestore)

Everything is under `organizations/{orgId}`. This lists what the code writes today. Collections proposed in `CONTEXT.md` but absent here do not exist yet.

## Conventions

| Suffix or field | Type and meaning |
|---|---|
| `…Minor` | integer, piastres or cents. `…BaseMinor` is always EGP |
| `…Milli` | integer, thousandths of a unit |
| `…Bps` | integer, hundredths of a percent |
| `amount`, `fromAmount`, `toAmount`, `fee` | integer minor units of the document's currency |
| `exchangeRate`, `accountingRate` | decimal text, EGP for 1 USD, up to 8 decimals |
| `date`, `postingDate`, `effectiveDate` | text `YYYY-MM-DD`, Africa/Cairo |
| `createdAt`, `postedAt`, `at` | text, ISO 8601 in UTC |
| `currency` | `EGP` or `USD` |
| *created stamp* | `createdBy`, `createdByName`, `createdAt` |
| *used rate* | `exchangeRate`, `exchangeRateId`, `exchangeRateDate`, `exchangeRateSource`, copied at posting |

## Collections

**Kind**: *ledger* is never changed after it is written · *document* changes only through its workflow · *derived* can be rebuilt from ledger records · *setup* is configuration.

| Collection (id) | Kind | Main fields | Refers to |
|---|---|---|---|
| `settings` (`accounting`) | setup | rateMaxAgeDays, maxSettlementRateDeviationBps, minMarginBps, valuationMethod | |
| `currencies` (code) | setup | name, nameAr, symbol, decimals, base | |
| `chartOfAccounts` (code) | setup | name, nameAr, type, parent, postable, currency, control, active | |
| `fiscalPeriods` (`YYYY-MM`) | setup | period, status `open`/`closed` | |
| `taxCodes` | setup | name, rateBps, active | |
| `users` (auth uid) | setup | name, email, roles[], active | Firebase Authentication |
| `customers`, `suppliers` | document | number, name, nameAr, currency, paymentTermsDays, creditLimitEgp, creditLimitUsd, taxNumber, contact fields | |
| `products` | document | sku, nameEn, nameAr, type, unit, weightGrams, volumeCm3, minStock, replacementCostUsdMinor, pricing, lastPurchase | |
| `warehouses` | setup | name, type, active | |
| `exchangeRates` | document, fixed once decided | effectiveDate, effectiveTime, kind, scope, accountingRate, buyingRate, sellingRate, source, status `pending`/`approved`/`rejected`, decidedBy | |
| `journalEntries` | ledger (only `reversedBy` is added) | number, postingDate, memo, sourceType, sourceId, totalMinor, lineCount, reversalOf, reversedBy, postedBy | source document |
| `journalLines` (`{entryId}_{nnn}`) | ledger | entryId, accountCode, debitMinor, creditMinor, currency, originalMinor (signed), exchangeRate, treasuryAccountId, partyType, partyId, productId, postingDate | journalEntries, chartOfAccounts |
| `accountBalances` (`{date}_{account}`) | derived | debitMinor, creditMinor, usdMinor | journalLines |
| `treasuryAccounts` | setup | name, kind `cash`/`bank`, currency, accountCode, active | chartOfAccounts |
| `treasuryBalances` (account id) | derived | currency, originalMinor, baseMinor | journalLines |
| `partyBalances` (`{type}_{id}`) | derived | EGP and USD: originalMinor, baseMinor | journalLines |
| `purchaseOrders` | document | number, supplierId, currency, totalMinor, status, lines[]: qtyMilli, unitPriceMinor, discountBps, netMinor, receivedMilli, billedMilli, grniMinor | suppliers, products |
| `goodsReceipts` | ledger | number, purchaseOrderId, warehouseId, *used rate*, lines[], totalBaseMinor, entryId | purchaseOrders |
| `vendorBills` | document | number, supplierInvoiceNo, kind `goods`/`landed_cost`, *used rate*, netMinor, taxMinor, totalMinor, totalBaseMinor, outstandingMinor, outstandingBaseMinor, documentStatus, paymentStatus, entryId | purchaseOrders, landedCosts |
| `landedCosts` | ledger | receiptId, method, components[], allocations[], totalBaseMinor, entryId | goodsReceipts |
| `stockMovements` | ledger | type, productId, warehouseId, qtyMilli, valueMinor (both signed), date, source | source document |
| `stockBalances` (`{warehouse}_{product}`) | derived | onHandMilli, reservedMilli | stockMovements |
| `stockValuations` (product id) | derived | qtyMilli, valueMinor (EGP) | stockMovements |
| `stockAdjustments` | ledger | direction, qty, unitCost, reason, valueMinor, entryId | products |
| `quotations`, `quotationVersions` (`{id}_{version}`) | document / ledger | number, version, currency, validUntil, showSecondary, rate, lines[], totalMinor, status | customers |
| `salesOrders` | document | number, currency, status, deliveryStatus, warehouseId, lines[]: reservedMilli, deliveredMilli, invoicedMilli | customers, quotations |
| `deliveryOrders` | ledger | number, salesOrderId, lines[], costMinor, entryId | salesOrders |
| `invoices` | document | as `vendorBills`, for customers | salesOrders |
| `payments` | document | direction `in`/`out`, treasuryAccountId, amount, fee, allocations[], *used rate*, settlementRate, fxGainMinor, status | invoices or vendorBills |
| `paymentAllocations` (`{payment}_{document}`) | ledger (only `reversed` is added) | amountMinor, carryingMinor, settlementBaseMinor, fxGainMinor, documentRate, settlementRate | payments |
| `currencyConversions` | ledger | from and to account, fromAmount, toAmount, actualRate, fee, fxGainMinor, entryId. Same-currency transfers too | treasuryAccounts |
| `expenses` | ledger | expenseAccount, amount, currency, baseMinor, payee, memo, entryId | treasuryAccounts |
| `fxRevaluations` (date) | document | *used rate*, adjustments[], status, entryId, reversalEntryId | journalEntries |
| `documentSequences` (prefix) | setup | next | |
| `idempotencyKeys` (hash of user and key) | technical | fingerprint, result, command, at | |
| `uniqueKeys` | technical | supplier invoice numbers, SKUs | |
| `auditLogs` | ledger | command, entityId, actorId, roles, input, result, at, correlationId | |

## Transaction boundaries

One command is one Firestore transaction. It reads everything first, then writes the document, journal, balances, stock, number, retry key and audit record together. Concurrent changes make Firestore retry the command from the start, up to ten attempts.

Consequences:

- Journals and documents are limited to 200 lines, one payment to 100 documents.
- Document numbers come from one counter per type, and all entries of one day update the same balance records. This suits a company posting a few entries per second, not bulk imports. Migration needs its own staged process.
- Revaluation reads all USD ledger lines up to its date. It will need period snapshots as history grows.

## Validation

Every input has a Zod schema next to its command in `src/server/commands/`. Totals, rates, statuses and permissions are recomputed on the server; the browser never sends them. Business rules raise a `DomainError` with a code that has English and Arabic texts.

## Security

`firestore.rules` and `storage.rules` deny every client request. The Admin SDK bypasses rules, so each command declares its permission and each page checks one. An automated test covers the Firestore rules; the Storage rules have not been tested.

## Indexes

`firestore.indexes.json`: exchange rates by kind, status and date; ledger lines by currency and date; ledger lines by account and date. They were derived by reading the queries and are **not yet confirmed on a real Firestore project**.

## Retention

Nothing is deleted. Ledger, document and audit retention periods need the accountant's and legal adviser's decision. `idempotencyKeys` can expire after 30 days once a Firestore time-to-live policy is set; it is not set.
