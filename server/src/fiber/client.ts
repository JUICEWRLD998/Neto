export const SHANNONS_PER_CKB = 100_000_000n;
export const CKB_PUDGE_EXPLORER_TX = "https://pudge.explorer.nervos.org/transaction";

export const toHex = (value: bigint | number): string => `0x${BigInt(value).toString(16)}`;
export const fromHex = (hex: string | null | undefined): bigint => BigInt(hex ?? "0x0");
export const shannonsToCkb = (shannons: bigint): number => Number(shannons) / 1e8;
export const ckbToShannons = (ckb: number): bigint => BigInt(Math.round(ckb * 1e8));
export const utf8ToHex = (value: string): string => `0x${Buffer.from(value, "utf8").toString("hex")}`;

export function outpointToTxHash(outpoint: string | null | undefined): string {
  if (!outpoint) return "0x0000000000000000000000000000000000000000000000000000000000000000";
  const raw = outpoint.replace(/^0x/, "");
  return `0x${raw.slice(0, 64)}`;
}

export interface FiberNodeInfo {
  version: string;
  commit_hash?: string;
  pubkey: string;
  node_name: string;
  addresses: string[];
  chain_hash: string;
  channel_count?: string;
  peers_count?: string;
}

export interface FiberPeerInfo {
  pubkey: string;
  address: string;
}

/** A UDT (stablecoin) type script, as Fiber takes it on invoices, routers and payments. */
export interface UdtTypeScript {
  code_hash: string;
  hash_type: string;
  args: string;
}

export interface FiberChannel {
  channel_id: string;
  is_public: boolean;
  is_acceptor: boolean;
  /** Set for UDT (stablecoin) channels; absent or null for plain CKB channels. */
  funding_udt_type_script?: UdtTypeScript | null;
  channel_outpoint: string | null;
  pubkey: string;
  state: {
    state_name: string;
    state_flags?: string;
  };
  local_balance: string;
  remote_balance: string;
  offered_tlc_balance: string;
  received_tlc_balance: string;
  enabled: boolean;
  tlc_expiry_delta: string;
  tlc_fee_proportional_millionths: string;
  failure_detail?: string | null;
}

export interface FiberGraphChannel {
  channel_outpoint: string;
  node1: string;
  node2: string;
  capacity: string;
  update_info_of_node1?: {
    fee_rate: string;
    tlc_expiry_delta: string;
    tlc_minimum_value: string;
  } | null;
  update_info_of_node2?: {
    fee_rate: string;
    tlc_expiry_delta: string;
    tlc_minimum_value: string;
  } | null;
}

export interface FiberInvoiceResult {
  invoice_address: string;
  invoice: {
    currency: string;
    amount: string | null;
    data: {
      payment_hash: string;
      timestamp: string;
    };
  };
  status?: "Open" | "Cancelled" | "Expired" | "Received" | "Paid";
}

export interface FiberRouterHop {
  target: string;
  channel_outpoint: string;
  amount_received: string;
  incoming_tlc_expiry: string;
}

export interface FiberPaymentResult {
  payment_hash: string;
  payment_preimage?: string | null;
  status: "Created" | "Inflight" | "Success" | "Failed";
  created_at: string;
  last_updated_at: string;
  failed_error?: string | null;
  fee: string;
  custom_records?: Record<string, string> | null;
}

export class FiberRpcError extends Error {
  code: number;
  rpcData?: unknown;

  constructor(method: string, code: number, message: string, rpcData?: unknown) {
    super(`Fiber RPC [${method}] (${code}): ${message}`);
    this.name = "FiberRpcError";
    this.code = code;
    this.rpcData = rpcData;
  }
}

export class FiberRpcClient {
  readonly rpcUrl: string;
  readonly label: string;
  private nextId = 1;

  constructor(rpcUrl: string, label = "fnn") {
    this.rpcUrl = rpcUrl;
    this.label = label;
  }

  async call<T>(method: string, params: unknown[] = [], timeoutMs = 15_000): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: this.nextId++,
          method,
          params,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      // A node that is down or too slow shows up as "fetch failed". Say which node, in words a user can act on.
      throw new Error(
        `The ${this.label} Fiber node did not answer (${method}). Nothing was changed. Check that the node is running and try again.`
      );
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} calling ${method} on ${this.label} (${this.rpcUrl})`);
    }

    const body = (await res.json()) as {
      result?: T;
      error?: { code: number; message: string; data?: unknown };
    };

    if (body.error) {
      throw new FiberRpcError(method, body.error.code, body.error.message, body.error.data);
    }

    return body.result as T;
  }

  nodeInfo(): Promise<FiberNodeInfo> {
    return this.call<FiberNodeInfo>("node_info", []);
  }

  listPeers(): Promise<{ peers: FiberPeerInfo[] }> {
    return this.call<{ peers: FiberPeerInfo[] }>("list_peers", []);
  }

  connectPeer(address: string, save = true): Promise<null> {
    return this.call<null>("connect_peer", [{ address, save }]);
  }

  listChannels(params: {
    pubkey?: string;
    include_closed?: boolean;
    only_pending?: boolean;
  } = {}): Promise<{ channels: FiberChannel[] }> {
    return this.call<{ channels: FiberChannel[] }>("list_channels", [params]);
  }

  openChannel(params: {
    pubkey: string;
    funding_amount: string;
    public?: boolean;
    tlc_fee_proportional_millionths?: string;
  }): Promise<{ temporary_channel_id: string }> {
    return this.call<{ temporary_channel_id: string }>("open_channel", [params]);
  }

  updateChannel(params: {
    channel_id: string;
    enabled?: boolean;
    tlc_expiry_delta?: string;
    tlc_minimum_value?: string;
    tlc_fee_proportional_millionths?: string;
  }): Promise<null> {
    return this.call<null>("update_channel", [params]);
  }

  graphChannels(params: { limit?: string; after?: string } = {}): Promise<{
    channels: FiberGraphChannel[];
  }> {
    return this.call<{ channels: FiberGraphChannel[] }>("graph_channels", [params]);
  }

  newInvoice(params: {
    amount: string;
    description?: string;
    currency: "Fibt" | "Fibb" | "Fibd";
    payment_hash?: string;
    payment_preimage?: string;
    hash_algorithm?: "sha256" | "ckb_hash";
    expiry?: string;
    final_expiry_delta?: string;
    allow_trampoline_routing?: boolean;
    /** Set for a stablecoin invoice; the amount is then in that token's raw units. */
    udt_type_script?: UdtTypeScript;
  }): Promise<FiberInvoiceResult> {
    return this.call<FiberInvoiceResult>("new_invoice", [params]);
  }

  getInvoice(paymentHash: string): Promise<FiberInvoiceResult> {
    return this.call<FiberInvoiceResult>("get_invoice", [{ payment_hash: paymentHash }]);
  }

  settleInvoice(paymentHash: string, paymentPreimage: string): Promise<null> {
    return this.call<null>("settle_invoice", [
      { payment_hash: paymentHash, payment_preimage: paymentPreimage },
    ]);
  }

  cancelInvoice(paymentHash: string): Promise<FiberInvoiceResult> {
    return this.call<FiberInvoiceResult>("cancel_invoice", [{ payment_hash: paymentHash }]);
  }

  buildRouter(params: {
    amount: string;
    hops_info: Array<{ pubkey: string; channel_outpoint?: string }>;
    final_tlc_expiry_delta?: string;
    udt_type_script?: UdtTypeScript;
  }): Promise<{ router_hops: FiberRouterHop[] }> {
    return this.call<{ router_hops: FiberRouterHop[] }>("build_router", [params]);
  }

  sendPayment(params: {
    invoice?: string;
    target_pubkey?: string;
    amount?: string;
    payment_hash?: string;
    trampoline_hops?: string[];
    max_fee_amount?: string;
    max_fee_rate?: string;
    keysend?: boolean;
    custom_records?: Record<string, string>;
    dry_run?: boolean;
  }): Promise<FiberPaymentResult> {
    return this.call<FiberPaymentResult>("send_payment", [params]);
  }

  sendPaymentWithRouter(params: {
    router: FiberRouterHop[];
    invoice?: string;
    payment_hash?: string;
    keysend?: boolean;
    udt_type_script?: UdtTypeScript;
    custom_records?: Record<string, string>;
    dry_run?: boolean;
  }): Promise<FiberPaymentResult> {
    return this.call<FiberPaymentResult>("send_payment_with_router", [params]);
  }

  getPayment(paymentHash: string): Promise<FiberPaymentResult> {
    return this.call<FiberPaymentResult>("get_payment", [{ payment_hash: paymentHash }]);
  }
}
