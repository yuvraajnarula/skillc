import { createHash } from "crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";

export interface EvalCacheEntry {
  cacheKey: string;
  irHash: string;
  prompt: string;
  judgeModel: string;
  rubricVersion: string;
  verdict: EvalVerdict;
  cachedAt: number;
}

export interface EvalVerdict {
  passed: boolean;
  triggerMatched: boolean;
  expectedTrigger: boolean;
  taskSuccess: boolean;
  latencyMs: number;
  tokensUsed: number;
  costUsd: number;
  errors: string[];
  details: Record<string, unknown>;
}

export interface EvalCacheOptions {
  cacheDir?: string;
  judgeModel?: string;
  rubricVersion?: string;
}

const DEFAULT_RUBRIC_VERSION = "1.0.0";

export function createEvalCache(options: EvalCacheOptions = {}): EvalCache {
  const cacheDir = options.cacheDir || ".skillc/eval-cache";
  return new EvalCache(cacheDir, options.judgeModel || "unknown", options.rubricVersion || DEFAULT_RUBRIC_VERSION);
}

export class EvalCache {
  private cacheDir: string;
  private judgeModel: string;
  private rubricVersion: string;
  private cacheMap: Map<string, EvalCacheEntry> | null = null;

  constructor(cacheDir: string, judgeModel: string, rubricVersion: string) {
    this.cacheDir = cacheDir;
    this.judgeModel = judgeModel;
    this.rubricVersion = rubricVersion;
  }

  private ensureCacheDir(): void {
    if (!existsSync(this.cacheDir)) {
      mkdirSync(this.cacheDir, { recursive: true });
    }
  }

  private getCacheFilePath(): string {
    return join(this.cacheDir, "eval-cache.json");
  }

  private loadCacheMap(): Map<string, EvalCacheEntry> {
    if (this.cacheMap) return this.cacheMap;

    this.ensureCacheDir();
    const cachePath = this.getCacheFilePath();
    if (!existsSync(cachePath)) {
      this.cacheMap = new Map();
      return this.cacheMap;
    }

    try {
      const content = readFileSync(cachePath, "utf-8");
      const entries = JSON.parse(content) as EvalCacheEntry[];
      this.cacheMap = new Map(entries.map(e => [e.cacheKey, e]));
      return this.cacheMap;
    } catch {
      this.cacheMap = new Map();
      return this.cacheMap;
    }
  }

  private saveCacheMap(): void {
    this.ensureCacheDir();
    const cachePath = this.getCacheFilePath();
    const entries = Array.from(this.cacheMap!.values());
    writeFileSync(cachePath, JSON.stringify(entries, null, 2), "utf-8");
  }

  public getCacheKey(irHash: string, prompt: string): string {
    const hash = createHash("sha256");
    hash.update(`${irHash}:${prompt}:${this.judgeModel}:${this.rubricVersion}`);
    return hash.digest("hex").slice(0, 16);
  }

  public get(irHash: string, prompt: string): EvalVerdict | null {
    const cacheKey = this.getCacheKey(irHash, prompt);
    const cacheMap = this.loadCacheMap();
    const entry = cacheMap.get(cacheKey);
    return entry?.verdict ?? null;
  }

  public set(irHash: string, prompt: string, verdict: EvalVerdict): void {
    const cacheKey = this.getCacheKey(irHash, prompt);
    this.cacheMap = this.loadCacheMap();
    this.cacheMap.set(cacheKey, {
      cacheKey,
      irHash,
      prompt,
      judgeModel: this.judgeModel,
      rubricVersion: this.rubricVersion,
      verdict,
      cachedAt: Date.now(),
    });
    this.saveCacheMap();
  }

  public clear(): void {
    this.cacheMap = new Map();
    this.ensureCacheDir();
    const cachePath = this.getCacheFilePath();
    if (existsSync(cachePath)) {
      writeFileSync(cachePath, JSON.stringify([], null, 2), "utf-8");
    }
  }

  public has(irHash: string, prompt: string): boolean {
    const cacheKey = this.getCacheKey(irHash, prompt);
    const cacheMap = this.loadCacheMap();
    return cacheMap.has(cacheKey);
  }

  public getStats(): { cached: number; total: number } {
    const cacheMap = this.loadCacheMap();
    return {
      cached: cacheMap.size,
      total: cacheMap.size,
    };
  }
}
