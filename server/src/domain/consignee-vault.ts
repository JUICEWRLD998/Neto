import crypto from "node:crypto";

export interface SealedPodSecret {
  paymentHash: string;
}

/**
 * Isolated Consignee / Receiving Dock key vault.
 * Preimage R is generated on the Receiving Dock side and NEVER exposed to
 * Shipper or Broker until the Dock explicitly verifies cargo and calls releaseSecret().
 */
export class ConsigneeVault {
  private secrets = new Map<string, { preimageR: string; paymentHashH: string }>();

  static sha256Hex(preimageHex: string): string {
    const clean = preimageHex.replace(/^0x/, "");
    const digest = crypto.createHash("sha256").update(Buffer.from(clean, "hex")).digest("hex");
    return `0x${digest}`;
  }

  static verifyPreimage(paymentHashH: string, preimageR: string): boolean {
    if (!/^0x[0-9a-fA-F]{64}$/.test(preimageR) || !/^0x[0-9a-fA-F]{64}$/.test(paymentHashH)) {
      return false;
    }
    return ConsigneeVault.sha256Hex(preimageR).toLowerCase() === paymentHashH.toLowerCase();
  }

  createSecret(loadId: string): SealedPodSecret {
    const preimageBytes = crypto.randomBytes(32);
    const preimageR = `0x${preimageBytes.toString("hex")}`;
    const paymentHashH = ConsigneeVault.sha256Hex(preimageR);
    this.secrets.set(loadId, { preimageR, paymentHashH });
    return { paymentHash: paymentHashH };
  }

  hasSecret(loadId: string): boolean {
    return this.secrets.has(loadId);
  }

  getHash(loadId: string): string | null {
    return this.secrets.get(loadId)?.paymentHashH ?? null;
  }

  /**
   * Only callable by Receiving Dock upon physical cargo inspection.
   * Verifies SHA256(R) == H before returning R.
   */
  releaseSecret(loadId: string, expectedHashH: string): string {
    const entry = this.secrets.get(loadId);
    if (!entry) {
      throw new Error(`Consignee vault has no sealed secret for load ${loadId}`);
    }
    if (!ConsigneeVault.verifyPreimage(expectedHashH, entry.preimageR)) {
      throw new Error(`Consignee vault integrity mismatch for load ${loadId}`);
    }
    return entry.preimageR;
  }

  clear(loadId: string): void {
    this.secrets.delete(loadId);
  }
}
