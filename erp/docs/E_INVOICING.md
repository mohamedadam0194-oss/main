# E-invoicing with the Egyptian Tax Authority (ETA)

Status: built and tested without the ETA. **It has not been run against the ETA's test or live system**, so it is not proof of compliance. Rules were read on 29 December 2026 from the ETA's [SDK site](https://sdk.invoicing.eta.gov.eg/); check them again before going live.

## How it works

| Step | Who | What happens |
|---|---|---|
| Prepare | invoices.post | Builds the ETA's Invoice v1.0 document from the posted invoice. The invoice page lists whatever is missing first |
| Sign | invoices.post | Download the text, sign it with the company seal, paste the signature back. A signature of another invoice is refused |
| Send | einvoices.submit | Sends the exact signed text once |
| Check status | einvoices.submit | Being checked, then Valid or Invalid with the reasons. An invalid or refused one can be prepared again |
| Cancel | invoices.reverse | Asks the ETA to cancel. The buyer can object, so the status changes only when the ETA reports it |

If the answer to a sending gets lost, the e-invoice stays "Sending" and cannot be sent again. Check status looks it up. If the ETA still does not have it after ten minutes (the time in which it recognises repeats), it can be sent again.

## What the owner needs to provide

1. ETA registration for e-invoicing, and the ERP registered on the ETA portal, which gives a **client ID and secret**. The [test system](https://sdk.invoicing.eta.gov.eg/faq/) has its own portal and credentials.
2. A **company seal** (eSeal certificate) from a provider approved in Egypt.
3. In ERP Settings, E-invoicing: registration number, registered name, branch code, activity code, address.
4. For each product its EGS or GS1 code as registered with the ETA; for each customer the type, registration number and address; for each tax code the ETA type, confirmed by the accountant.

The client ID and secret go only into the hosting settings (`ETA_CLIENT_ID`, `ETA_CLIENT_SECRET`). Never put them, or a seal, in this public repository or in a chat. `ETA_ENVIRONMENT` stays `preprod` until the owner approves going live.

## Signature

CAdES-BES, SHA-256, detached, content type `1.2.840.113549.1.7.5`, over the UTF-8 text the ERP gives out, returned in Base64 ([ETA description](https://sdk.invoicing.eta.gov.eg/signature-creation/)). The ERP checks that the signature belongs to the text; the ETA checks the certificate. Once the kind of seal is known (USB token, provider's service), this step can be automated.

Document version 0.9 has the same content without signature checking. The ERP allows it unsigned on the test system only.

## Rules built in

- The national ID of a person is needed from EGP 25,000 ([ETA, 1 August 2024](https://eta.gov.eg/ar/news/tkhfyd-alhd-aladny-lqymt-alfatwrt-alalktrwnyt-allazm-ladarj-byanat-alrqm-alqwmy-llmshtry)). It is a setting.
- An invoice entered for an earlier day is reported with the time 10:00 UTC of that day, because the ERP keeps only the date.
- The document version, codes and totals follow the ETA's [validation rules](https://sdk.invoicing.eta.gov.eg/document-validation-rules/).

## To confirm on the ETA test system

- How it treats an unsigned 0.9 document, and a person without ID below the limit.
- Quotation marks in product names inside the signed text.
- The time allowed between the invoice date and sending, and the cancellation period. The ETA sets both; the ERP does not warn about them.

## Not built

Credit and debit notes, export documents, withholding tax and other taxes besides VAT, e-receipts for retail customers, automatic status checks, received supplier e-invoices.
