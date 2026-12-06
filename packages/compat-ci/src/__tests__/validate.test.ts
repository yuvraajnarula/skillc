import { describe, it, expect } from "vitest";
import { validateArtifacts, generateReport } from "../validate.js";

describe("Compat CI", () => {
  it("should validate skill output directory", () => {
    const result = validateArtifacts({
      outputDir: "E:/skillc/skill-output",
      targets: ["cursor", "markdown", "script"],
    });
    
    expect(result.overall).toBe(true);
    expect(result.reports.length).toBe(3);
    expect(result.summary.total).toBe(3);
    expect(result.summary.passed).toBe(3);
    expect(result.summary.failed).toBe(0);
    
    const cursorReport = result.reports.find(r => r.target === "cursor");
    expect(cursorReport).toBeDefined();
    expect(cursorReport!.valid).toBe(true);
    expect(cursorReport!.metadata.ruleCount).toBe(1);
    
    const markdownReport = result.reports.find(r => r.target === "markdown");
    expect(markdownReport).toBeDefined();
    expect(markdownReport!.valid).toBe(true);
    expect(markdownReport!.metadata.skillCount).toBe(1);
    
    const scriptReport = result.reports.find(r => r.target === "script");
    expect(scriptReport).toBeDefined();
    expect(scriptReport!.valid).toBe(true);
    expect(scriptReport!.metadata.scriptCount).toBe(1);
  });
  
  it("should generate readable report", () => {
    const result = validateArtifacts({
      outputDir: "E:/skillc/skill-output",
      targets: ["cursor", "markdown", "script"],
    });
    
    const report = generateReport(result);
    expect(report).toContain("Compatibility CI Report");
    expect(report).toContain("PASS");
    expect(report).toContain("CURSOR");
    expect(report).toContain("MARKDOWN");
    expect(report).toContain("SCRIPT");
  });
});