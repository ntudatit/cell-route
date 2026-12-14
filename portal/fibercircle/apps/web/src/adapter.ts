import type { Circle, Session, Signature } from "./api";

export type Action = "create" | "join" | "start" | "commit" | "open" | "close";

export interface Draft {
  id: string;
  debit: string;
  fee: string;
  submit: (sent: (hash: string) => void) => Promise<void>;
}

export interface WalletAdapter {
  prepare?: (circle: Circle, action: Action) => Promise<Draft>;
  connect(): Promise<string>;
  sign(address: string, message: string): Promise<Signature>;
  disconnect(): Promise<void>;
}

export interface PortalAccount {
  address: string;
  lockHash: string;
  supported: boolean;
  open(): void;
  wallet: WalletAdapter;
  session: { current: Session | null };
  assertCurrent(): Promise<void>;
}
