# The problem Neto addresses, with sources

Every figure below comes from the linked source, read in a web search on 2026-12-18. Where a source is a vendor or
trade group with a commercial interest, the line says so. Nothing here is a Neto measurement, and Neto has no customer
data yet. Neto's claim is narrow: it changes who holds the money and when it moves, and it does not fix freight in general.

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

## 4. What is not claimed

- No claim that Neto is cheaper than factoring for every carrier. Neto's testnet fees are not mainnet fees.
- No claim about market size. I did not find a sourced figure for the number of loads that could use pay-at-delivery
  settlement, so none is given.
- No customer quotes. Neto has none yet.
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
