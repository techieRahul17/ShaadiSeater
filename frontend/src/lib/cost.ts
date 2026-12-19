import type { RunCost } from "../api/types";

/** Two digits that mean something, however small: $0.00087, $1.20, $12. */
export function dollars(usd: number): string {
  if (usd <= 0) return "$0";
  const places = usd >= 10 ? 0 : usd >= 0.1 ? 2 : Math.min(8, 1 - Math.floor(Math.log10(usd)));
  return `$${usd.toFixed(places)}`;
}

const SERVICES: Record<RunCost["items"][number]["service"], [name: string, unit: string, units: string]> = {
  "step-functions": ["Step Functions", "workflow step", "workflow steps"],
  lambda: ["Lambda", "run", "runs"],
  "api-gateway": ["API Gateway", "request", "requests"],
  dynamodb: ["DynamoDB", "KB saved", "KB saved"],
};

export interface CostLine {
  name: string;
  used: string;
  usd: number;
  /** Of the total, from 0 to 1. */
  share: number;
}

/** The services, dearest first. */
export function costLines(cost: RunCost): CostLine[] {
  return cost.items
    .map((i) => {
      const [name, one, many] = SERVICES[i.service] ?? [i.service, "unit", "units"];
      return {
        name,
        used: `${i.quantity} ${i.quantity === 1 ? one : many}${i.gbSeconds ? `, ${i.gbSeconds.toFixed(1)} GB-seconds` : ""}`,
        usd: i.usd,
        share: cost.usd ? i.usd / cost.usd : 0,
      };
    })
    .sort((a, b) => b.usd - a.usd);
}
