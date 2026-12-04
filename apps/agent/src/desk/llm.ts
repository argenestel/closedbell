/**
 * LLM judgment layer. Claude picks among the policy's *allowed* candidates and writes the
 * rationale that goes on the HCS tape. It never sees keys and cannot create new actions;
 * the rails re-validate whatever it returns. No API key → the policy decides alone.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { env } from "../config.js";
import { candidates, decideByPolicy, policyChoice } from "./policy.js";
import { validateCandidate } from "./rails.js";
import type { Decision, Mandate, MarketView } from "./types.js";

const MODEL = "claude-opus-5-5";

const Choice = z.object({
  candidateIndex: z.number().int(),
  rationale: z.string(),
  risks: z.array(z.string()),
});

const SYSTEM = `You are ClosedBell, an execution desk for tokenized US stocks on Hedera.
Customers (usually other agents) pay you to handle a stock-token mandate. You choose ONE of the
pre-computed candidate actions; every candidate marked allowed has already passed deterministic
risk rails. You may not invent actions, sizes or prices.

How to judge:
- A token print while the cash market is closed is not information about fair value.
- Buy evidence only when it could change which action is right.
- Prefer partial fills within the premium cap over waiting when the reference is live.
- An apparent crash that matches a split ratio is a unit problem, not a buying opportunity.
- The customer's mandate (cap, expiry, after-hours consent) binds you; payment never relaxes it.

Write the rationale in 2-3 plain sentences anyone can follow on a public decision log. Say "over fair value" as a percentage, not basis points.`;

let client: Anthropic | null = null;
function anthropic(): Anthropic | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic();
  return client;
}

export async function decide(m: Mandate, v: MarketView, cashHbar: number): Promise<Decision> {
  const base = decideByPolicy(m, v, cashHbar);
  const c = anthropic();
  if (!c) return base;

  const { list } = candidates(m, v, cashHbar);
  const allowed = list.map((x, i) => ({ i, ...x })).filter((x) => x.allowed);
  if (allowed.length <= 1) return base;

  try {
    const res = await c.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: "medium", format: zodOutputFormat(Choice) },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: JSON.stringify({
            mandate: m,
            market: v,
            fairValuePerToken: base.fairValuePerToken,
            policyPick: list.indexOf(policyChoice(list, m, v)),
            candidates: list.map((x, i) => ({ index: i, ...x })),
          }),
        },
      ],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) return base;
    const pick = list[res.parsed_output.candidateIndex];
    if (!pick || !pick.allowed || validateCandidate(pick, m, v)) return base; // rails win
    return {
      ...base,
      chosen: pick,
      rationale: res.parsed_output.rationale,
      decidedBy: "llm",
    };
  } catch (err) {
    console.warn("llm decision failed, using policy:", err instanceof Error ? err.message : err);
    return base;
  }
}
