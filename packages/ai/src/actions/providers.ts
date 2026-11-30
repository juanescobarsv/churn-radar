// Side-effect interfaces for approved actions. Every method is idempotent per `actionId`: a second
// call with the same id returns the first result and causes no second effect. The fakes in
// fakes.ts and any real provider must pass the same suite (provider-contract.ts).

export interface EmailRequest {
  actionId: number;
  accountId: number;
  to: string;
  subject: string;
  body: string;
}

export interface DiscountRequest {
  actionId: number;
  accountId: number;
  percent: number;
  months: number;
  codePrefix?: string;
}

export interface AlertRequest {
  actionId: number;
  accountId: number;
  channel: string;
  summary: string;
  severity: "low" | "medium" | "high";
}

export interface EmailProvider {
  send(req: EmailRequest): Promise<{ ref: string }>;
}

export interface DiscountProvider {
  createCode(req: DiscountRequest): Promise<{ code: string }>;
}

export interface AlertProvider {
  notify(req: AlertRequest): Promise<{ ref: string }>;
}

export interface ActionProviders {
  email: EmailProvider;
  discount: DiscountProvider;
  alert: AlertProvider;
}
