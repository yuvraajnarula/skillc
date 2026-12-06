export interface CursorRuleSchema {
  description: string;
  globs: string[];
  alwaysApply: boolean;
}

export interface SkillMarkdownSchema {
  name: string;
  description: string;
  version: string;
  triggers: string[];
  globs: string[];
  steps: string[];
  checks: CheckSchema[];
  actions: ActionSchema[];
  references: ReferenceSchema[];
}

export interface CheckSchema {
  type: "file" | "json" | "exit";
  params: Record<string, unknown>;
}

export interface ActionSchema {
  command: string;
  args: string[];
  description?: string;
  risk?: "high" | "medium" | "low";
}

export interface ReferenceSchema {
  title: string;
  path: string;
}

export interface ScriptSchema {
  language: "javascript" | "python";
  content: string;
  dryRun: boolean;
  maxOutputTokens: number;
}

export interface CompatReport {
  target: "cursor" | "markdown" | "claude" | "script";
  valid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
  metadata: Record<string, unknown>;
}

export interface ValidationError {
  code: string;
  message: string;
  path: string;
  severity: "error" | "warning";
}

export interface ValidationWarning {
  code: string;
  message: string;
  path: string;
}

// JSON Schema definitions for validation (plain objects to avoid TS complexity with JSONSchemaType)
export const cursorRuleSchema = {
  type: "object",
  required: ["description", "globs", "alwaysApply"],
  properties: {
    description: { type: "string", minLength: 1 },
    globs: { type: "array", items: { type: "string" }, minItems: 1 },
    alwaysApply: { type: "boolean" },
  },
  additionalProperties: false,
};

export const skillMarkdownSchema = {
  type: "object",
  required: ["name", "description", "version", "triggers", "globs", "steps", "checks", "actions", "references"],
  properties: {
    name: { type: "string", minLength: 1 },
    description: { type: "string", minLength: 1 },
    version: { type: "string", pattern: "^\\d+\\.\\d+\\.\\d+$" },
    triggers: { type: "array", items: { type: "string" }, minItems: 1 },
    globs: { type: "array", items: { type: "string" } },
    steps: { type: "array", items: { type: "string" } },
    checks: {
      type: "array",
      items: {
        type: "object",
        required: ["type", "params"],
        properties: {
          type: { type: "string", enum: ["file", "json", "exit"] },
          params: { type: "object" },
        },
      },
    },
    actions: {
      type: "array",
      items: {
        type: "object",
        required: ["command", "args"],
        properties: {
          command: { type: "string", minLength: 1 },
          args: { type: "array", items: { type: "string" } },
          description: { type: ["string", "null"] },
          risk: { type: "string", enum: ["high", "medium", "low"] },
        },
      },
    },
    references: {
      type: "array",
      items: {
        type: "object",
        required: ["title", "path"],
        properties: {
          title: { type: "string", minLength: 1 },
          path: { type: "string", minLength: 1 },
        },
      },
    },
  },
  additionalProperties: false,
};

export const scriptSchema = {
  type: "object",
  required: ["language", "content", "dryRun", "maxOutputTokens"],
  properties: {
    language: { type: "string", enum: ["javascript", "python"] },
    content: { type: "string", minLength: 1 },
    dryRun: { type: "boolean" },
    maxOutputTokens: { type: "integer", minimum: 100, maximum: 100000 },
  },
  additionalProperties: false,
};