# Market: the problem, the first users and the plan

Sections 1 to 3 describe the problem. Every figure in them comes from the linked source, read in a web search on 2026-12-18. Where a source is a vendor or
trade group with a commercial interest, the line says so. Nothing here is a Neto measurement, and Neto has no customer
data yet. Neto's claim is narrow: it changes who holds the money and when it moves, and it does not fix freight in general.
Sections 4 to 8 are the go-to-market plan. Each line there is marked as a plan or an assumption, because none of it has
been tested with a customer.

## 1. Carriers wait for their money

- Standard broker payment terms are commonly 30 days from receipt of the invoice and its paperwork. One broker's
  published policy says exactly this ([Jotform-hosted broker payment policy](https://form.jotform.com/242286926364061)).
  FreightWaves describes a 30 to 45 day wait for standard payment
  ([FreightWaves, "The broker offers you quick pay"](https://www.freightwaves.com/news/the-broker-offers-you-quick-pay-and-it-sounds-like-free-money-read-this-before-you-take-it)).
- Getting paid sooner costs the carrier a fee. Published examples:
  - Uber Freight's quick pay takes 2.5% and pays within two business days of document approval
    ([Uber Freight terms](https://www.uber.com/us/en/legal/uber-freight-quick-pay-terms-and-conditions/)).
  - Werner publishes a 1.5% service fee ([Werner](https://werner.com/?p=299)).
  - FreightWaves reports quick pay fees from 1% to 5% depending on the broker and the load, with no standard
    ([same FreightWaves article](https://www.freightwaves.com/news/the-broker-offers-you-quick-pay-and-it-sounds-like-free-money-read-this-before-you-take-it)).
- Source quality: these are published terms and trade press, not a survey. They show the range, not an average.

**What Neto does about it:** the shipper's money is locked before the truck moves, and it reaches the carrier the
moment the receiving dock signs. There is no invoice and no 30-day wait to discount. The carrier pays no quick-pay fee,
because the broker's fee is disclosed up front and paid in the same payment.

## 2. Detention is common and poorly measured

- FMCSA's study of detention found detention on about 1 in 10 stops, lasting 1.4 hours beyond the 2-hour standard on
  average. Average dwell time was 3.4 hours
  ([FMCSA, impact of driver detention time](https://www.fmcsa.dot.gov/research-and-analysis/impact-driver-detention-time-safety-and-operations)).
- GAO found no industry-wide data on how often detention happens. Its interviews with more than 300 drivers and
  industry representatives indicated it happens regularly, and it recommended further FMCSA study
  ([GAO-11-198](https://www.gao.gov/products/GAO-11-198)).
- The DOT Inspector General estimated that 15 more minutes of average dwell time raises the expected crash rate by
  6.2%, and estimated lost annual earnings of $1.1 billion to $1.3 billion for for-hire truckload drivers
  ([OIG, summarised in TRID](https://trid.trb.org/View/1502785)). FMCSA replied that current data was too limited to
  draw firm conclusions. Another summary cites a different crash figure from the same work (4.7%), so treat that number
  with care.
- Press coverage of the GAO report mentioned shipper detention fees of $40 to $80 per hour, depending on the contract
  ([Overdrive](https://www.overdriveonline.com/business/article/14875221/gao-fmcsa-should-study-wait-time-further)).
  This is a reported range, not a measured average.
- I did not find a federal finding on how often detention goes unpaid. Neto does not claim one.

**What Neto does about it:** the dock's check-in starts a detention meter that pays the carrier by keysend during the
wait, from escrow that is already locked. The carrier does not have to invoice for it afterwards.

## 3. Fraud, double brokering and identity theft

- Verisk CargoNet counted 3,625 cargo theft incidents in the US and Canada in 2024, up 27% from the year before
  ([Insurance Business, citing CargoNet](https://www.insurancebusinessmag.com/us/news/breaking-news/cargo-theft-at-record-highs-what-brokers-need-to-know-546996.aspx?linkId=863200952)).
  CargoNet is an industry data service funded by insurers.
- The Transportation Intermediaries Association's State of Fraud report (April 2025) found truckload freight is the
  mode most targeted by fraud (97% of respondents), that 22% of respondents lost more than $200,000 to fraud in six
  months, and that simple double brokering was the most commonly reported scam (28%)
  ([TIA State of Fraud, April 2025](https://member.tianet.org/TIAnetOrg/Member%20Resources/White-Papers/State-of-Fraud-in-the-Industry-April-2025.aspx),
  [coverage](https://www.logisticsmgmt.com/article/new_tia_report_examines_deepening_freight_fraud_crisis/Freight_Fraud)).
  TIA is a trade group for brokers, and the respondents are its members.
- Truckstop's 2024 freight fraud report counted more than $455 million in reported losses to theft, fraud and
  impersonation ([SDC Executive](https://www.sdcexec.com/transportation/trucking/news/22939985/truckstopcom-supply-chain-companies-experience-455m-in-losses-due-to-cargo-fraud-truckstop-report)).
  Truckstop sells fraud-prevention products, so this is a vendor figure.
- In an owner-operator survey, 23% said they were stiffed entirely by both brokers in a double-brokering scheme
  ([Overdrive survey coverage](https://www.overdriveonline.com/business/article/15819815/majority-of-ownerops-victims-of-freight-fraud-broker-tricks-survey)).
- Overdrive notes that fraud which does not end in a stolen load barely registers in national statistics, so official
  totals probably understate it. I did not find one official 2025 government report on double brokering.

**What Neto does about it:** three things, and only these.

1. The broker never holds the money, so a broker cannot take the money and disappear. The broker earns a fee that is
   disclosed in the same payment.
2. The payout address is typed by the carrier on its own link, and the dispatcher cannot set or change it. A
   dispatcher cannot route the pay to their own wallet.
3. At the door, the dock types the carrier's USDOT number and Neto checks it against the load. A mismatch blocks the
   release. When an FMCSA data source is configured, Neto also checks that the USDOT belongs to an active carrier.

**What Neto does not do:** it does not prove the person at the door is the carrier's driver, and it does not prove the
payout wallet belongs to the carrier's company. A carrier whose USDOT number was stolen and whose crew is present can
still pass the typed-USDOT match. Neto reduces one part of the fraud surface and says so.

## 4. Who uses it first

**Carriers.** Most US trucking companies are very small. ATA's *American Trucking Trends 2025* counts 91.5% of
carriers running 10 or fewer trucks, and about half running one truck
([FleetOwner summary](https://www.fleetowner.com/research/truck-by-numbers/media-gallery/55338098/trucking-by-the-numbers-2025-overview-carrier-composition-costs-and-impact)).
A one-truck carrier has no finance team. It waits 30 to 45 days or gives up 1% to 5% for quick pay (section 1).
Neto asks nothing of the carrier except a USDOT number: the driver opens a link on a phone at the dock, and the
payment arrives when the dock accepts the freight. No app, no wallet, no account.

**Brokers.** The first broker to use Neto is one that already pays carriers fast to win capacity, and pays for it
with its own working capital. Neto pays the carrier from the shipper's locked payment, so the broker gets the same
carrier benefit without funding it. The broker's fee is paid in the same step, so the broker still earns on every
load. This is an assumption: no broker has been interviewed yet.

**Loads.** Spot truckload loads moved by a carrier the broker has not worked with before. That is where double
brokering and identity theft happen (section 3), and where a payment that only the dock can release, to the carrier
whose USDOT number matches, removes the reward for the fraud.

## 5. How Neto would charge (untested)

The plan is a flat 0.5% of the freight charge per settled load, paid by the broker. On a $1,500 load that is $7.50.
Today the carrier pays $15 to $75 on the same load for quick pay at 1% to 5% (section 1). Fiber routing fees are a
fraction of a cent per payment and do not drive the cost.

This price has not been tested with any broker or carrier. It is written down so that it can be tested, not because
it is known to work.

## 6. How it reaches users (plan, not done)

1. **Through the broker's software.** Neto already exposes what a transport management system needs: `POST /api/loads`
   to book a load, role tokens for the dock and the carrier, and HMAC-signed webhooks (`load.settled`,
   `load.cancelled`) when money moves. One TMS integration reaches every broker on that TMS.
2. **One lane type first.** Start with refrigerated and dry van spot loads with new carriers, where the broker
   already checks the carrier's USDOT number. Neto moves that check to the dock door and ties payment to it.
3. **Where brokers talk about fraud.** The Transportation Intermediaries Association runs fraud programmes and
   publishes the fraud figures in section 3. Its members are the first audience for a payment that a double
   broker cannot redirect.
4. **The carrier comes with the load.** A carrier does not sign up. It receives a link with the load, so carrier
   acquisition costs nothing.

None of these steps has started. Neto today is a testnet prototype built by one person.

## 7. Why now

- Freight fraud is rising. CargoNet counted 3,625 cargo theft incidents in 2024, up 27% (section 3).
- FMCSA's broker transparency rule is moving again. It cleared review at the Office of Management and Budget in
  early December 2026 ([Overdrive](https://www.overdriveonline.com/regulations/article/16579838/fmcsas-broker-transparency-rule-clears-omb)),
  and law firms report a supplemental proposal focused on chain of custody and cargo theft
  ([CCJ](https://www.ccjdigital.com/regulations/safety-compliance/article/16580797/fmcsa-broker-transparency-rule-2026-cargo-theft-redefining-brokers),
  [Lexology](https://www.lexology.com/library/detail.aspx?g=aaa6d21b-f3c8-4a70-bec6-20df9a1a0682)).
  It is a proposal, not a rule, and I have not checked it against the Federal Register. A payment record that shows
  who paid whom, for which load, at which dock, is the kind of record such a rule asks for.
- Fiber Network now runs hold invoices, trampoline routing and UDT (token) channels on CKB testnet. A conditional,
  dollar-denominated payment between three parties needs all three.

## 8. Path to mainnet

- **A dollar token.** nUSD is a test token. Mainnet needs a USD stablecoin issued as a UDT on CKB, with Fiber
  channels funded in it.
- **Cash in and cash out.** Shippers pay in dollars and carriers need dollars in a bank. Both sides need a regulated
  on-ramp and off-ramp partner. Neto does not do this and does not plan to.
- **Carrier-run nodes.** Today Neto runs all three Fiber nodes. A carrier can already settle a load on its own node
  (the "Own node" flow in the load console). Larger carriers and brokers would run their own.
- **Legal review.** Payment terms between shipper, broker and carrier are contracts. No lawyer has reviewed how a
  hold invoice fits them.

## 9. What is not claimed

- No claim that Neto is cheaper than factoring for every carrier. Neto's testnet fees are not mainnet fees.
- No claim about market size. I did not find a sourced figure for the number of loads that could use pay-at-delivery
  settlement, so none is given.
- No customer quotes or interviews. Neto has none yet. Sections 4 to 6 are plans and assumptions to test.
- The custody limit stands: a wallet-funded load is held in a deposit wallet Neto controls until the lock. The custody
  check on the Trust proof page bounds that, and does not remove it. See [TRUST-MODEL.md](TRUST-MODEL.md).

## Sources read

| Source | Type |
|---|---|
| [FMCSA detention study](https://www.fmcsa.dot.gov/research-and-analysis/impact-driver-detention-time-safety-and-operations) | Federal agency |
| [GAO-11-198](https://www.gao.gov/products/GAO-11-198) | Federal oversight body |
| [TRID record for the OIG detention report](https://trid.trb.org/View/1502785) | Research index |
| [Overdrive on the GAO report](https://www.overdriveonline.com/business/article/14875221/gao-fmcsa-should-study-wait-time-further) | Trade press |
| [Uber Freight quick pay terms](https://www.uber.com/us/en/legal/uber-freight-quick-pay-terms-and-conditions/) | Published company terms |
| [Werner](https://werner.com/?p=299) | Published company terms |
| [FreightWaves, quick pay](https://www.freightwaves.com/news/the-broker-offers-you-quick-pay-and-it-sounds-like-free-money-read-this-before-you-take-it) | Trade press |
| [TIA State of Fraud, April 2025](https://member.tianet.org/TIAnetOrg/Member%20Resources/White-Papers/State-of-Fraud-in-the-Industry-April-2025.aspx) | Trade group |
| [Truckstop 2024 fraud report, via SDC Executive](https://www.sdcexec.com/transportation/trucking/news/22939985/truckstopcom-supply-chain-companies-experience-455m-in-losses-due-to-cargo-fraud-truckstop-report) | Vendor |
| [CargoNet 2024 count, via Insurance Business](https://www.insurancebusinessmag.com/us/news/breaking-news/cargo-theft-at-record-highs-what-brokers-need-to-know-546996.aspx?linkId=863200952) | Industry data service |
| [Overdrive owner-operator fraud survey](https://www.overdriveonline.com/business/article/15819815/majority-of-ownerops-victims-of-freight-fraud-broker-tricks-survey) | Trade press |
| [ATA American Trucking Trends 2025, via FleetOwner](https://www.fleetowner.com/research/truck-by-numbers/media-gallery/55338098/trucking-by-the-numbers-2025-overview-carrier-composition-costs-and-impact) | Trade group data, trade press |
| [Overdrive, broker transparency rule clears OMB](https://www.overdriveonline.com/regulations/article/16579838/fmcsas-broker-transparency-rule-clears-omb) | Trade press |
| [CCJ, broker transparency and cargo theft](https://www.ccjdigital.com/regulations/safety-compliance/article/16580797/fmcsa-broker-transparency-rule-2026-cargo-theft-redefining-brokers) | Trade press |
| [Lexology, supplemental proposal](https://www.lexology.com/library/detail.aspx?g=aaa6d21b-f3c8-4a70-bec6-20df9a1a0682) | Law firm commentary |
