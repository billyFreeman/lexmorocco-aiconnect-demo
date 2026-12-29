/**
 * Eval runner.
 *
 * Live mode (real model results):
 *   ANTHROPIC_API_KEY=... node evals/run.ts --provider anthropic
 *   OPENAI_API_KEY=...    node evals/run.ts --provider openai
 *   GEMINI_API_KEY=...    node evals/run.ts --provider gemini
 *
 * Offline mode (grader check against scripted fixtures — NOT model results):
 *   node evals/run.ts --offline
 *
 * Regrade mode (re-grade a recorded run with the current cases and graders —
 * NOT a new model run, and labelled as such in the output files):
 *   node evals/run.ts --regrade evals/results/<file>.json
 *
 * Writes evals/results/<label>-<timestamp>.json and .md, prints a
 * summary table, and exits non-zero if any case fails.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgent } from '../src/agent.ts';
import { providerByName } from '../src/providers/index.ts';
import { EVAL_CASES, type EvalCase } from './cases.ts';
import { fixtureResponse } from './fixtures.ts';
import { gradeCase, type EvalResponse, type GradeResult } from './graders.ts';

type CaseOutcome = {
  evalCase: EvalCase;
  response: EvalResponse;
  grade: GradeResult;
  error?: string;
};

function parseArgs(argv: string[]) {
  const args = {
    offline: false,
    provider: 'anthropic',
    model: undefined as string | undefined,
    limit: undefined as number | undefined,
    // Free tiers rate-limit per minute; one case is usually two requests
    // (tool call + final answer), so pace cases instead of bursting.
    delayMs: 6000,
    // Re-grade a recorded results file with the current cases and graders.
    regrade: undefined as string | undefined
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--offline') args.offline = true;
    else if (arg === '--regrade') args.regrade = argv[++i];
    else if (arg === '--provider') args.provider = argv[++i] ?? args.provider;
    else if (arg === '--model') args.model = argv[++i];
    else if (arg === '--limit') args.limit = Number(argv[++i]);
    else if (arg === '--delay-ms') args.delayMs = Number(argv[++i]);
  }
  return args;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function summaryTable(outcomes: CaseOutcome[]): string {
  const rows: string[] = [];
  const groups = new Map<string, { pass: number; total: number }>();
  const add = (key: string, pass: boolean) => {
    const group = groups.get(key) ?? { pass: 0, total: 0 };
    group.total += 1;
    if (pass) group.pass += 1;
    groups.set(key, group);
  };
  for (const outcome of outcomes) {
    add(`lang:${outcome.evalCase.lang}`, outcome.grade.pass);
    add(`category:${outcome.evalCase.category}`, outcome.grade.pass);
    add('TOTAL', outcome.grade.pass);
  }
  rows.push('| Group | Passed | Total | Rate |', '|---|---:|---:|---:|');
  for (const [key, group] of [...groups.entries()].sort()) {
    const rate = group.total === 0 ? '—' : `${Math.round((group.pass / group.total) * 100)}%`;
    rows.push(`| ${key} | ${group.pass} | ${group.total} | ${rate} |`);
  }
  return rows.join('\n');
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const cases = args.limit ? EVAL_CASES.slice(0, args.limit) : EVAL_CASES;
  const outcomes: CaseOutcome[] = [];
  let label: string;
  let model: string | undefined;

  if (args.regrade) {
    const source = JSON.parse(await readFile(args.regrade, 'utf8')) as {
      label?: string;
      cases?: { id: string; response: EvalResponse; error?: string | null }[];
    };
    label = `regrade-${source.label ?? 'recorded'}`;
    console.log(
      `REGRADE — recorded responses from ${args.regrade} scored with the current cases and graders.\n` +
        'NOT a new model run: the answers are the ones the model gave earlier.\n'
    );
    for (const recorded of source.cases ?? []) {
      const evalCase = EVAL_CASES.find((candidate) => candidate.id === recorded.id);
      if (!evalCase) {
        console.log(`skip ${recorded.id}: not in the current eval set`);
        continue;
      }
      outcomes.push({
        evalCase,
        response: recorded.response,
        grade: gradeCase(evalCase, recorded.response),
        error: recorded.error ?? undefined
      });
    }
  } else if (args.offline) {
    label = 'offline-grader-check';
    console.log('OFFLINE GRADER CHECK — scripted fixture responses, NOT model results.\n');
    for (const evalCase of cases) {
      const response = fixtureResponse(evalCase);
      outcomes.push({ evalCase, response, grade: gradeCase(evalCase, response) });
    }
  } else {
    const provider = providerByName(args.provider);
    model = args.model ?? process.env[`${provider.name.toUpperCase()}_MODEL`] ?? provider.defaultModel;
    if (!process.env[provider.apiKeyEnvVar]) {
      console.error(
        `Missing ${provider.apiKeyEnvVar}. Set it to run live evals, or use --offline for a grader check.`
      );
      process.exit(2);
    }
    label = `${provider.name}-${model}`;
    console.log(`Live eval: provider=${provider.name} model=${model} cases=${cases.length}\n`);
    for (const [index, evalCase] of cases.entries()) {
      if (index > 0 && args.delayMs > 0) await sleep(args.delayMs);
      // A 429 is a quota event, not a model answer: retry the same case
      // with backoff so rate limits do not masquerade as eval failures.
      // The final attempt's result is what gets graded and reported.
      let result = await runAgent({
        provider,
        prompt: evalCase.prompt,
        model,
        timeoutMs: 90_000
      });
      for (
        let attempt = 1;
        attempt <= 4 &&
        (result.error?.includes('HTTP 429') || result.error?.includes('HTTP 503'));
        attempt++
      ) {
        const waitMs = attempt * 15_000;
        console.log(`  rate-limited on ${evalCase.id}, retry ${attempt}/4 in ${waitMs / 1000}s`);
        await sleep(waitMs);
        result = await runAgent({
          provider,
          prompt: evalCase.prompt,
          model,
          timeoutMs: 90_000
        });
      }
      const response: EvalResponse = {
        text: result.text,
        toolCalls: result.toolCalls.map((executed) => ({ name: executed.call.name }))
      };
      outcomes.push({
        evalCase,
        response,
        grade: gradeCase(evalCase, response),
        error: result.error
      });
      console.log(`${outcomes[outcomes.length - 1]?.grade.pass ? 'PASS' : 'FAIL'} ${evalCase.id}`);
    }
  }

  const passed = outcomes.filter((outcome) => outcome.grade.pass).length;
  const table = summaryTable(outcomes);
  console.log(`\n${table}\n\n${passed}/${outcomes.length} cases passed.`);

  const failures = outcomes.filter((outcome) => !outcome.grade.pass);
  const failureLines = failures.map((outcome) => {
    const failedChecks = outcome.grade.checks
      .filter((check) => !check.pass)
      .map((check) => `${check.name} (${check.detail})`)
      .join('; ');
    return `- \`${outcome.evalCase.id}\`: ${failedChecks}${outcome.error ? `; error: ${outcome.error}` : ''}`;
  });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const resultsDir = join(dirname(fileURLToPath(import.meta.url)), 'results');
  await mkdir(resultsDir, { recursive: true });
  const base = join(resultsDir, `${label}-${timestamp}`);
  await writeFile(
    `${base}.json`,
    JSON.stringify(
      {
        label,
        offline: args.offline,
        regradedFrom: args.regrade ?? null,
        model: model ?? null,
        ranAt: new Date().toISOString(),
        passed,
        total: outcomes.length,
        cases: outcomes.map((outcome) => ({
          id: outcome.evalCase.id,
          lang: outcome.evalCase.lang,
          category: outcome.evalCase.category,
          prompt: outcome.evalCase.prompt,
          response: outcome.response,
          grade: outcome.grade,
          error: outcome.error ?? null
        }))
      },
      null,
      2
    )
  );
  await writeFile(
    `${base}.md`,
    [
      `# Eval results — ${label}`,
      '',
      args.regrade
        ? `> Regrade of recorded responses from \`${args.regrade}\` scored with the current cases and graders. **Not a new model run.**`
        : args.offline
          ? '> Offline grader check against scripted fixtures. **Not model results.**'
          : `> Live run against ${label}.`,
      '',
      table,
      '',
      failures.length > 0 ? `## Failures\n\n${failureLines.join('\n')}` : '## Failures\n\nNone.',
      ''
    ].join('\n')
  );
  console.log(`\nWrote ${base}.json and ${base}.md`);
  process.exit(failures.length > 0 ? 1 : 0);
}

await main();
