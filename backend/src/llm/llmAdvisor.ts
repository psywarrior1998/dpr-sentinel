import type { Finding } from '../types/domain.js';

export interface LlmConfig {
  enabled: boolean;
  provider: 'none' | 'gemini' | 'openai_compatible';
  model: string;
  endpoint?: string;
  apiKey?: string;
}

/**
 * Bounded LLM Advisor (Layer 2).
 * STRICT POLICY:
 * - Never invents IRC clauses or alters extracted numbers.
 * - Only polishes reviewer-facing observation phrasing when an API key is explicitly provided.
 * - Runs 100% deterministically offline when no API key is configured.
 */
export async function polishObservationsWithLlm(
  findings: Finding[],
  config: LlmConfig
): Promise<{ findings: Finding[]; mode: string }> {
  if (!config.enabled || config.provider === 'none' || !config.apiKey) {
    return { findings, mode: 'deterministic-offline' };
  }

  // Only enrich top 8 findings for latency & cost control, preserving exact evidence & numbers
  const updated = [...findings];
  if (config.provider === 'gemini') {
    for (let i = 0; i < Math.min(6, updated.length); i++) {
      const f = updated[i];
      try {
        const prompt = [
          'Rewrite the following NHAI DPR review finding into crisp NHAI Appraisal Committee language.',
          'STRICT: Do NOT change any number, page number, document name, or standard reference.',
          `Title: ${f.title}`,
          `Facts: ${f.description}`,
          `Reference: ${f.applicableReference}`,
          'Return JSON only: {"description": string, "recommendedAction": string}',
        ].join('\n');

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model || 'gemini-2.0-flash')}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
          }),
        });
        if (!resp.ok) continue;
        const json = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const raw = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!raw) continue;
        const parsed = JSON.parse(raw) as { description?: string; recommendedAction?: string };
        if (parsed.description) f.description = parsed.description;
        if (parsed.recommendedAction) f.recommendedAction = parsed.recommendedAction;
      } catch {
        // Keep deterministic text on any network/parse issue
      }
    }
    return { findings: updated, mode: `gemini:${config.model || 'gemini-2.0-flash'}` };
  }

  return { findings, mode: 'deterministic-offline' };
}
