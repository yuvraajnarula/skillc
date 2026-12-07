import { z } from "zod";

export const TargetConfigSchema = z.object({
  maxTokens: z.number().positive(),
  compressionLevel: z.enum(["lossless", "structural", "aggressive"]),
  spillDir: z.string().default("refs"),
});

export const SkillcConfigSchema = z.object({
  targets: z.object({
    claude: TargetConfigSchema.optional(),
    cursor: TargetConfigSchema.optional(),
    markdown: TargetConfigSchema.optional(),
  }).default({}),
  defaultTarget: z.enum(["claude", "cursor", "markdown"]).default("claude"),
  eval: z.object({
    cacheDir: z.string().default(".skillc/eval-cache"),
    judgeModel: z.string().optional(),
    judgeBaseUrl: z.string().optional(),
    semanticThreshold: z.number().min(0).max(1).default(0.72),
  }).optional(),
  policy: z.object({
    autoMerge: z.boolean().default(false),
    spillThreshold: z.number().default(500),
  }).optional(),
});

export type TargetConfig = z.infer<typeof TargetConfigSchema>;
export type SkillcConfig = z.infer<typeof SkillcConfigSchema>;

export const DEFAULT_TARGET_CONFIGS: Record<string, TargetConfig> = {
  claude: { maxTokens: 2000, compressionLevel: "structural", spillDir: "refs" },
  cursor: { maxTokens: 1000, compressionLevel: "structural", spillDir: "refs" },
  markdown: { maxTokens: 5000, compressionLevel: "lossless", spillDir: "refs" },
};