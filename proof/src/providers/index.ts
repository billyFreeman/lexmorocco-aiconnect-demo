import type { Provider } from '../types.ts';
import { anthropicProvider } from './anthropic.ts';
import { geminiProvider } from './gemini.ts';
import { openaiProvider } from './openai.ts';

export const PROVIDERS: Record<Provider['name'], Provider> = {
  anthropic: anthropicProvider,
  openai: openaiProvider,
  gemini: geminiProvider
};

export function providerByName(name: string): Provider {
  const provider = PROVIDERS[name as Provider['name']];
  if (!provider) {
    throw new Error(
      `Unknown provider "${name}". Known providers: ${Object.keys(PROVIDERS).join(', ')}.`
    );
  }
  return provider;
}
