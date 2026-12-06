import { claudeWebProvider } from "./claude-web.js";
import { geminiWebProvider } from "./gemini-web.js";

const providers = new Map([
  ["gemini-web", geminiWebProvider],
  ["claude-web", claudeWebProvider]
]);

export function getProvider(id) {
  const provider = providers.get(id);
  if (!provider) throw new Error(`Unknown provider: ${String(id)}`);
  return provider;
}

export function listProviderModels(id, config, deps) {
  return getProvider(id).listModels(config, deps);
}
