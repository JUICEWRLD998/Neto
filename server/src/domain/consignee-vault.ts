import crypto from "node:crypto";

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

/**
 * Release-key checks for the receiving dock.
 *
 * The dock creates the release key R on its own device and gives Neto only
 * H = SHA256(R). The server never stores R. It sees R for the first time when
 * the dock (or the driver who scanned the dock's QR code) presents it at
 * delivery, and it refuses any R that does not hash to the load's H.
 */
export class ConsigneeVault {
  static isHex32(value: unknown): value is string {
    return typeof value === "string" && HEX32.test(value);
  }

  static sha256Hex(preimageHex: string): string {
    const clean = preimageHex.replace(/^0x/, "");
    const digest = crypto.createHash("sha256").update(Buffer.from(clean, "hex")).digest("hex");
    return `0x${digest}`;
  }

  static verifyPreimage(paymentHashH: string, preimageR: string): boolean {
    if (!ConsigneeVault.isHex32(preimageR) || !ConsigneeVault.isHex32(paymentHashH)) {
      return false;
    }
    return ConsigneeVault.sha256Hex(preimageR).toLowerCase() === paymentHashH.toLowerCase();
  }

  /**
   * What a dock device does: make R locally and publish only H.
   * Used by scripts and tests that act as the dock. The API never calls it.
   */
  static generateDockKey(): { preimage: string; paymentHash: string } {
    const preimage = `0x${crypto.randomBytes(32).toString("hex")}`;
    return { preimage, paymentHash: ConsigneeVault.sha256Hex(preimage) };
  }

  /** Throws unless `preimage` is the key for `paymentHash`. */
  static assertRelease(loadId: string, paymentHash: string | null, preimage: unknown): string {
    if (!paymentHash) {
      throw new Error(`Load ${loadId} has no locked payment hash`);
    }
    if (!ConsigneeVault.isHex32(preimage)) {
      throw new Error("Release key must be 32 bytes of hex (0x + 64 hex characters)");
    }
    if (!ConsigneeVault.verifyPreimage(paymentHash, preimage)) {
      throw new Error(
        `Release key does not match load ${loadId}: SHA256(key) is not the payment hash the dock published`
      );
    }
    return preimage.toLowerCase();
  }
}
