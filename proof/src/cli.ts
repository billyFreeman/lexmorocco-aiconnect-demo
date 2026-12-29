/**
 * One-shot chat CLI: stream one answer, showing tool calls as they happen.
 *
 *   ANTHROPIC_API_KEY=... node src/cli.ts --provider anthropic "إمتى الجلسة الجاية؟"
 *   OPENAI_API_KEY=...    node src/cli.ts --provider openai "When is my next hearing?"
 *   GEMINI_API_KEY=...    node src/cli.ts --provider gemini "Quels documents manquent ?"
 */
import { runAgent } from './agent.ts';
import { providerByName } from './providers/index.ts';

function parseArgs(argv: string[]): { provider: string; model?: string; prompt: string } {
  let provider = 'anthropic';
  let model: string | undefined;
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--provider') provider = argv[++i] ?? provider;
    else if (arg === '--model') model = argv[++i];
    else words.push(arg);
  }
  return { provider, model, prompt: words.join(' ') };
}

const { provider: providerName, model, prompt } = parseArgs(process.argv.slice(2));
if (prompt.trim() === '') {
  console.error('Usage: node src/cli.ts --provider <anthropic|openai|gemini> [--model <id>] "<question>"');
  process.exit(2);
}

const provider = providerByName(providerName);
const result = await runAgent({
  provider,
  prompt,
  model,
  timeoutMs: 60_000,
  onTextDelta: (text) => process.stdout.write(text)
});

process.stdout.write('\n');
for (const executed of result.toolCalls) {
  console.error(
    `[tool] ${executed.call.name}(${JSON.stringify(executed.call.args)}) -> ${
      executed.isError ? 'ERROR ' : ''
    }${executed.resultContent}`
  );
}
console.error(
  `[done] provider=${provider.name} rounds=${result.rounds} stop=${result.stopReason}` +
    (result.usage
      ? ` usage=in:${result.usage.inputTokens ?? '?'} out:${result.usage.outputTokens ?? '?'}`
      : '')
);
if (result.error) {
  console.error(`[error] ${result.error}`);
  process.exit(1);
}
