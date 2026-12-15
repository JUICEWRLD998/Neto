# Neto

**3-hop Fiber Network freight escrow that kills double-brokering and streams dock detention live.**

Neto settles brokered freight loads atomically across a 3-hop Fiber payment channel route (`Shipper -> Broker -> Carrier`) locked to the Receiving Dock's Proof-of-Delivery secret `R`, enforces the broker's exact disclosed commission natively via Fiber's `tlc_fee_proportional_millionths`, streams live per-minute dock detention directly to the carrier with zero broker skim, and anchors an immutable FMCSA 49 CFR 371.3 POD Receipt Cell on Nervos CKB.

## Status

- **Phase P0 (In Progress):** Real `fnn v0.10.1` 3-node Pudge Testnet risk spike & CKB L1 POD Receipt Cell verification.
