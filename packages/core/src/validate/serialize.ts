import { readFileSync, writeFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import type { SkillIR, Lockfile } from "../parse/types.js";
import { serializeIR, deserializeIR, computeIRHash, computeSourceHash } from "./graph.js";

export { serializeIR, deserializeIR } from "./graph.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export function writeIR(ir: SkillIR, outputPath: string): void {
  writeFileSync(outputPath, serializeIR(ir), "utf-8");
}

export function readIR(inputPath: string): SkillIR {
  const content = readFileSync(inputPath, "utf-8");
  return deserializeIR(content);
}

export function writeLockfile(lockfile: Lockfile, projectRoot: string): void {
  const lockPath = join(projectRoot, ".skillc.lock");
  writeFileSync(lockPath, JSON.stringify(lockfile, null, 2), "utf-8");
}

export function readLockfile(projectRoot: string): Lockfile | null {
  const lockPath = join(projectRoot, ".skillc.lock");
  if (!existsSync(lockPath)) return null;
  const content = readFileSync(lockPath, "utf-8");
  return JSON.parse(content);
}

export function shouldRecompile(sourcePath: string, projectRoot: string): boolean {
  const lockfile = readLockfile(projectRoot);
  if (!lockfile) return true;

  const sourceContent = readFileSync(sourcePath, "utf-8");
  const currentSourceHash = computeSourceHash(sourceContent);

  return lockfile.sourceHash !== currentSourceHash;
}

export function createLockfile(ir: SkillIR, sourceContent: string): Lockfile {
  return {
    irHash: ir.hash,
    sourceHash: computeSourceHash(sourceContent),
    timestamp: Date.now(),
    version: "0.1",
  };
}