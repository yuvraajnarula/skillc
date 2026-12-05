import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { spawnSync } from "child_process";
import type { Block, SkillIR } from "../../../parse/types.js";
import { generateScript } from "../script-synth.js";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createIR(blocks: Block[]): SkillIR {
  return {
    version: "0.1",
    meta: { name: "test-skill", description: "Test runner output" },
    blocks,
    edges: [],
    hash: "test",
  };
}

function createBlockBase(id: string) {
  return {
    id,
    sourceRef: { startLine: 0, endLine: 0, sourceHash: "test" },
    confidence: 1,
  };
}

function runGeneratedScript(ir: SkillIR) {
  const directory = mkdtempSync(join(process.cwd(), ".skillc-test-"));
  temporaryDirectories.push(directory);
  const scriptPath = join(directory, "run.mjs");
  writeFileSync(scriptPath, generateScript(ir, "javascript"), "utf-8");
  return spawnSync(process.execPath, [scriptPath], {
    cwd: directory,
    encoding: "utf-8",
  });
}

describe("generateScript", () => {
  it("emits step instructions and passes action arguments to the child process", () => {
    const ir = createIR([
      {
        ...createBlockBase("step-1"),
        type: "Step",
        instruction: "Prepare the project",
        order: 0,
      },
      {
        ...createBlockBase("action-1"),
        type: "Action",
        command: process.execPath,
        args: ["-e", "process.stdout.write(process.argv[1])", "argument-passed"],
      },
    ]);

    const result = runGeneratedScript(ir);

    expect(result.status).toBe(0);
    const events = (result.stdout ?? "").trim().split(/\r?\n/).map(line => JSON.parse(line));
    expect(events[0]).toMatchObject({
      type: "step",
      name: "step-1",
      instruction: "Prepare the project",
      order: 0,
    });
    expect(events[1]).toMatchObject({
      type: "action",
      name: "action-1",
      ok: true,
      stdout: "argument-passed",
    });
  });

  it("rejects malformed YAML instead of treating readable files as valid", () => {
    const directory = mkdtempSync(join(process.cwd(), ".skillc-test-"));
    temporaryDirectories.push(directory);
    const yamlPath = join(directory, "invalid.yaml");
    writeFileSync(yamlPath, "key: first\nkey: second\n", "utf-8");
    const ir = createIR([
      {
        ...createBlockBase("check-1"),
        type: "Check",
        kind: "yaml",
        params: { path: yamlPath },
        onFail: "stop",
      },
    ]);
    const scriptPath = join(directory, "run.mjs");
    writeFileSync(scriptPath, generateScript(ir, "javascript"), "utf-8");

    const result = spawnSync(process.execPath, [scriptPath], {
      cwd: directory,
      encoding: "utf-8",
    });

    expect(result.status).toBe(1);
    const event = JSON.parse((result.stdout ?? "").trim());
    expect(event).toMatchObject({
      type: "check",
      name: "check-1",
      ok: false,
    });
    expect(event.message).toContain("Invalid YAML");
  });
});
