import "@clip/config/load-repository-env";
import { execFileSync } from "node:child_process";
import Stripe from "stripe";
import {
  classifyStripeTestConfig,
  PAID_PLAN_CODES,
  requireStripeTestKey,
  validateStripeTestPrice
} from "./stripe-test-tools.js";

function version(
  command: string,
  args: string[] = ["--version"]
): string | null {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return null;
  }
}
const nodeOk = Number(process.versions.node.split(".")[0]) === 24;
const pnpm =
  process.env.npm_config_user_agent?.match(/pnpm\/([^\s]+)/)?.[1] ??
  version(process.platform === "win32" ? "pnpm.cmd" : "pnpm");
const cli = version(process.platform === "win32" ? "stripe.exe" : "stripe");
const status = classifyStripeTestConfig(process.env);
console.log(
  `Node                        ${nodeOk ? `OK (${process.version})` : `WRONG (${process.version})`}`
);
console.log(
  `pnpm                        ${pnpm === "11.19.0" ? "OK (11.19.0)" : pnpm ? `WRONG (${pnpm})` : "MISSING"}`
);
console.log(
  `Stripe secret               ${process.env.STRIPE_SECRET_KEY ? "PRESENT" : "MISSING"}`
);
console.log(
  `Stripe mode                 ${status === "LIVE_REJECTED" ? "LIVE (REJECTED)" : process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_") ? "TEST" : "UNKNOWN"}`
);
for (const code of PAID_PLAN_CODES)
  console.log(
    `${code[0] + code.slice(1).toLowerCase()} price`.padEnd(28),
    process.env[`STRIPE_${code}_PRICE_ID`] ? "CONFIGURED" : "MISSING"
  );
console.log(
  `Webhook secret              ${!process.env.STRIPE_WEBHOOK_SECRET ? "MISSING" : process.env.STRIPE_WEBHOOK_SECRET.startsWith("whsec_") ? "CONFIGURED" : "INVALID"}`
);
console.log(
  `Stripe CLI                  ${cli ? `INSTALLED (${cli})` : "MISSING"}`
);
console.log(`Billing status              ${status}`);

if (process.argv.includes("--validate-prices")) {
  const stripe = new Stripe(requireStripeTestKey(process.env));
  for (const code of PAID_PLAN_CODES) {
    const id = process.env[`STRIPE_${code}_PRICE_ID`];
    if (!id) throw new Error(`STRIPE_${code}_PRICE_ID is missing`);
    await validateStripeTestPrice(stripe, code, id);
    console.log(`${code} remote Price          VALID`);
  }
}

if (
  !nodeOk ||
  pnpm !== "11.19.0" ||
  ["LIVE_REJECTED", "MISCONFIGURED"].includes(status)
)
  process.exitCode = 1;
