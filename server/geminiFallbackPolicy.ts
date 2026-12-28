/** Explicit owner opt-in: Gemini may answer only after GPT-OSS upstream failure. */
export function geminiFallbackEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.GEMINI_FALLBACK_ENABLED === 'true';
}
export function geminiFallbackConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const key = env.GEMINI_API_KEY?.trim() || '';
  return geminiFallbackEnabled(env) && !!key && !/^(?:none|null|undefined)$/i.test(key);
}
export function isGeminiFallbackResponse(reply: { model?: unknown; upstream_model?: unknown; upstream_provider?: unknown }, env: NodeJS.ProcessEnv = process.env): boolean {
  return geminiFallbackConfigured(env) && reply.upstream_provider === 'gemini' &&
    typeof reply.model === 'string' && /^gemini-[a-z0-9][a-z0-9.-]*$/i.test(reply.model) && reply.upstream_model === reply.model;
}
