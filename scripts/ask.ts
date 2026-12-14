// Ask the agent one question from the command line.
// Usage: npm run ask -- "How did Brent move after the April 2025 US tariff announcement?"
import { askAgent } from "../src/agent.ts";

const question = process.argv.slice(2).join(" ").trim();
if (!question) {
  console.error('Usage: npm run ask -- "your question"');
  process.exit(1);
}

const r = await askAgent(question, { log: () => {} });
console.log("\n" + r.answer + "\n");
console.log("--- tool calls ---");
for (const c of r.tool_calls) console.log(`${c.name}(${JSON.stringify(c.input)})${"error" in c.result ? "  -> ERROR: " + c.result.error : ""}`);
console.log(`--- ${r.model}, stop=${r.stop_reason}, tokens in/out ${r.usage.input_tokens}/${r.usage.output_tokens} ---`);
