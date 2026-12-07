import type { LLMJudge } from "./harness.js";

export interface LocalJudgeOptions {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  temperature?: number;
  maxTokens?: number;
}

const DEFAULT_BASE_URL = "http://localhost:11434/v1";
const DEFAULT_MODEL = "gpt-4-turbo";
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_TEMPERATURE = 0;
const DEFAULT_MAX_TOKENS = 500;

export function createLocalJudge(options: LocalJudgeOptions = {}): LLMJudge {
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL;
  const model = options.model || DEFAULT_MODEL;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const temperature = options.temperature ?? DEFAULT_TEMPERATURE;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;

  return {
    async evaluate(prompt: string, response: string, expected: string): Promise<{ score: number; reasoning: string }> {
      const systemPrompt = `You are evaluating whether an agent's response correctly addresses the user's prompt. The expected outcome is: ${expected}. Return a JSON object with: { "score": number (0-1), "reasoning": string }`;

      const requestBody = {
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Prompt: ${prompt}\n\nResponse: ${response}` },
        ],
        temperature,
        max_tokens: maxTokens,
        response_format: { type: "json_object" },
      };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (options.apiKey) {
          headers["Authorization"] = `Bearer ${options.apiKey}`;
        }
        const response = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });

        clearTimeout(timeout);

        if (!response.ok) {
          const errorText = await response.text().catch(() => "unknown error");
          return {
            score: 0,
            reasoning: `Local judge request failed: ${response.status} ${response.statusText} - ${errorText}`,
          };
        }

        const data = await response.json();
        const content = data.choices?.[0]?.message?.content;

        if (!content) {
          return {
            score: 0,
            reasoning: "Local judge returned empty response",
          };
        }

        try {
          const parsed = typeof content === "string" ? JSON.parse(content) : content;
          return {
            score: typeof parsed.score === "number" ? Math.max(0, Math.min(1, parsed.score)) : 0,
            reasoning: typeof parsed.reasoning === "string" ? parsed.reasoning : "no reasoning provided",
          };
        } catch {
          return {
            score: 0,
            reasoning: `Failed to parse judge response: ${content}`,
          };
        }
      } catch (error) {
        clearTimeout(timeout);
        if (error instanceof Error && error.name === "AbortError") {
          return {
            score: 0,
            reasoning: `Local judge request timed out after ${timeoutMs}ms`,
          };
        }
        return {
          score: 0,
          reasoning: `Local judge request failed: ${error instanceof Error ? error.message : "unknown error"}`,
        };
      }
    },
  };
}

export function isLocalJudgeAvailable(options: LocalJudgeOptions = {}): Promise<boolean> {
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL;

  return fetch(`${baseUrl}/models`, {
    method: "GET",
    headers: {
      "Accept": "application/json",
    },
  })
    .then((response) => response.ok)
    .catch(() => false);
}
