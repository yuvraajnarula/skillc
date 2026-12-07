import type { SkillIR, TriggerBlock } from "../parse/types.js";

export interface SemanticMatchResult {
  matched: boolean;
  confidence: number;
  matchedPhrase?: string;
  reasoning?: string;
}

export interface SemanticThresholdOptions {
  threshold: number;
  enabled: boolean;
}

const STOP_WORDS = new Set([
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "do", "does", "did", "will", "would", "could",
  "should", "may", "might", "must", "shall", "can", "need", "dare",
  "ought", "used", "to", "of", "in", "for", "on", "with", "at", "by",
  "from", "as", "into", "through", "during", "before", "after", "above",
  "below", "between", "under", "again", "further", "then", "once", "here",
  "there", "when", "where", "why", "how", "all", "each", "every", "both",
  "few", "more", "most", "other", "some", "such", "no", "nor", "not",
  "only", "own", "same", "so", "than", "too", "very", "just", "also",
  "now", "and", "but", "or", "if", "because", "until", "while", "about",
  "this", "that", "these", "those", "i", "me", "my", "myself", "we",
  "our", "ours", "ourselves", "you", "your", "yours", "yourself",
  "yourselves", "he", "him", "his", "himself", "she", "her", "hers",
  "herself", "it", "its", "itself", "they", "them", "their", "theirs",
  "themselves", "what", "which", "who", "whom", "whose", "am",
]);

export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];
  let current = "";
  for (const ch of lower) {
    if ((ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9")) {
      current += ch;
    } else {
      if (current.length >= 2 && !STOP_WORDS.has(current)) {
        tokens.push(current);
      }
      current = "";
    }
  }
  if (current.length >= 2 && !STOP_WORDS.has(current)) {
    tokens.push(current);
  }
  return tokens;
}

export function getTermFrequency(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const token of tokens) {
    tf.set(token, (tf.get(token) ?? 0) + 1);
  }
  return tf;
}

export function computeIDF(
  documents: string[]
): Map<string, number> {
  const df = new Map<string, number>();
  const n = documents.length;
  for (const doc of documents) {
    const uniqueTokens = new Set(tokenize(doc));
    for (const token of uniqueTokens) {
      df.set(token, (df.get(token) ?? 0) + 1);
    }
  }
  const idf = new Map<string, number>();
  for (const [token, count] of df.entries()) {
    idf.set(token, Math.log((n + 1) / (count + 1)) + 1);
  }
  return idf;
}

export function bm25Score(
  query: string,
  document: string,
  idf: Map<string, number>,
  k1 = 1.2,
  b = 0.75
): number {
  const queryTokens = tokenize(query);
  const docTokens = tokenize(document);
  if (queryTokens.length === 0 || docTokens.length === 0) return 0;

  const docTf = getTermFrequency(docTokens);
  const docLength = docTokens.length;
  const avgDocLength = docLength;

  let score = 0;
  for (const queryToken of queryTokens) {
    const tf = docTf.get(queryToken) ?? 0;
    const idfWeight = idf.get(queryToken) ?? 0;
    const numerator = tf * (k1 + 1);
    const denominator = tf + k1 * (1 - b + b * (docLength / (avgDocLength || 1)));
    score += idfWeight * (numerator / denominator);
  }

  return score;
}

export function semanticMatch(
  prompt: string,
  triggers: TriggerBlock[],
  idf: Map<string, number>,
  options: SemanticThresholdOptions
): SemanticMatchResult {
  if (!options.enabled) {
    return {
      matched: false,
      confidence: 0,
      reasoning: "semantic matching disabled",
    };
  }

  const promptLower = prompt.toLowerCase();
  let bestMatch: SemanticMatchResult = {
    matched: false,
    confidence: 0,
    reasoning: "no semantic match above threshold",
  };

  for (const trigger of triggers) {
    for (const phrase of trigger.phrases) {
      if (!phrase.trim()) continue;

      const exactMatch = promptLower.includes(phrase.toLowerCase());
      if (exactMatch) {
        return {
          matched: true,
          confidence: 1.0,
          matchedPhrase: phrase,
          reasoning: "exact phrase match",
        };
      }

      const score = bm25Score(phrase, prompt, idf);
      if (score > bestMatch.confidence) {
        bestMatch = {
          matched: false,
          confidence: score,
          matchedPhrase: phrase,
          reasoning: `semantic similarity score ${score.toFixed(3)}`,
        };
      }
    }
  }

  if (bestMatch.confidence >= options.threshold) {
    bestMatch.matched = true;
    bestMatch.reasoning = `semantic match above threshold (${options.threshold}): ${bestMatch.reasoning}`;
  }

  return bestMatch;
}

export function buildTriggerIDF(triggers: TriggerBlock[]): Map<string, number> {
  const phrases = triggers
    .flatMap((t) => t.phrases.filter((p) => p.trim()))
    .map((p) => p.toLowerCase());
  return computeIDF(phrases);
}

export function evaluateTriggersWithSemantic(
  ir: Pick<SkillIR, "blocks">,
  cases: {
    positivePrompts?: string[];
    negativePrompts?: string[];
    filePaths?: string[];
  },
  semanticOptions: SemanticThresholdOptions
): {
  positivePrompts: Array<{
    prompt: string;
    matched: boolean;
    exactMatch: boolean;
    semanticConfidence: number;
    matchedPhrase?: string;
  }>;
  negativePrompts: Array<{
    prompt: string;
    matched: boolean;
    exactMatch: boolean;
    semanticConfidence: number;
    matchedPhrase?: string;
  }>;
  filePaths: Array<{ path: string; matched: boolean }>;
  passed: boolean;
} {
  const triggers = ir.blocks.filter(
    (block): block is TriggerBlock => block.type === "Trigger"
  );
  const idf = buildTriggerIDF(triggers);

  const evaluatePrompt = (
    prompt: string
  ): {
    matched: boolean;
    exactMatch: boolean;
    semanticConfidence: number;
    matchedPhrase?: string;
  } => {
    const exactResult = evaluateExactMatch(prompt, triggers);
    if (exactResult.matched) {
      return {
        ...exactResult,
        semanticConfidence: 1.0,
      };
    }

    const semanticResult = semanticMatch(prompt, triggers, idf, semanticOptions);
    return {
      matched: semanticResult.matched,
      exactMatch: false,
      semanticConfidence: semanticResult.confidence,
      matchedPhrase: semanticResult.matchedPhrase,
    };
  };

  const positivePrompts = (cases.positivePrompts ?? []).map((prompt) => {
    const result = evaluatePrompt(prompt);
    return {
      prompt,
      ...result,
    };
  });

  const negativePrompts = (cases.negativePrompts ?? []).map((prompt) => {
    const result = evaluatePrompt(prompt);
    return {
      prompt,
      ...result,
    };
  });

  const filePaths = (cases.filePaths ?? []).map((path) => ({
    path,
    matched: triggers.some((trigger) =>
      trigger.globs.some((glob) => matchesGlob(path, glob))
    ),
  }));

  return {
    positivePrompts,
    negativePrompts,
    filePaths,
    passed:
      positivePrompts.every((r) => r.matched) &&
      negativePrompts.every((r) => !r.matched) &&
      filePaths.every((r) => r.matched),
  };
}

function evaluateExactMatch(
  prompt: string,
  triggers: TriggerBlock[]
): {
  matched: boolean;
  exactMatch: boolean;
  semanticConfidence: number;
  matchedPhrase?: string;
} {
  const normalizedPrompt = prompt.toLowerCase();
  const matchedTrigger = triggers.find((trigger) =>
    trigger.alwaysApply ||
    trigger.phrases.some(
      (phrase) => phrase.trim() !== "" && normalizedPrompt.includes(phrase.toLowerCase())
    )
  );

  if (matchedTrigger) {
    const matchedPhrase = matchedTrigger.phrases.find(
      (phrase) => phrase.trim() !== "" && normalizedPrompt.includes(phrase.toLowerCase())
    );
    return {
      matched: true,
      exactMatch: true,
      semanticConfidence: 1.0,
      matchedPhrase,
    };
  }

  return {
    matched: false,
    exactMatch: false,
    semanticConfidence: 0,
  };
}

function matchesGlob(path: string, glob: string): boolean {
  const normalizedPath = path.replace(/\\/g, "/").replace(/^\.\//, "");
  let pattern = "^";

  for (let index = 0; index < glob.length; index++) {
    const character = glob[index];
    if (character === undefined) continue;
    if (character === "*" && glob[index + 1] === "*") {
      if (glob[index + 2] === "/") {
        pattern += "(?:.*/)?";
        index += 2;
      } else {
        pattern += ".*";
        index++;
      }
    } else if (character === "*") {
      pattern += "[^/]*";
    } else if (character === "?") {
      pattern += "[^/]";
    } else {
      pattern += character.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
    }
  }

  return new RegExp(`${pattern}$`).test(normalizedPath);
}
