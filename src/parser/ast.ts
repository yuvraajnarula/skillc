import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkFrontmatter from "remark-frontmatter";
import { visit } from "unist-util-visit";
import type { Root, YAML, Heading, Paragraph, List, ListItem, Code, Text, Node } from "mdast";
import type { SkillMeta } from "../ir/types.js";
import * as yaml from "js-yaml";

export interface ParsedSkill {
  meta: SkillMeta;
  ast: Root;
  frontmatterRaw: string;
  contentLines: string[];
}

export function parseSkillSource(source: string): ParsedSkill {
  const processor = unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ["yaml"]);

  const tree = processor.parse(source) as Root;

  let frontmatterRaw = "";
  let meta: SkillMeta = {
    name: "",
    description: "",
  };

  visit(tree, "yaml", (node: YAML) => {
    const value = node.value ?? "";
    frontmatterRaw = String(value);
    try {
      const parsed = JSON.parse(String(value)) as Partial<SkillMeta>;
      meta = { ...meta, ...parsed };
    } catch {
      try {
        const parsed = yaml.load(String(value)) as Partial<SkillMeta>;
        meta = { ...meta, ...parsed };
      } catch {
      }
    }
  });

  const contentLines = source.split("\n");

  return { meta, ast: tree, frontmatterRaw, contentLines };
}

export interface ASTNodeInfo {
  node: Node;
  startLine: number;
  endLine: number;
  content: string;
}

export function extractNodesWithLocation(tree: Root, source: string): ASTNodeInfo[] {
  const lines = source.split("\n");
  const results: ASTNodeInfo[] = [];

  visit(tree, (node: Node) => {
    if (node.position) {
      const startLine = node.position.start.line - 1;
      const endLine = node.position.end.line - 1;
      const content = lines.slice(startLine, endLine + 1).join("\n");
      results.push({ node, startLine, endLine, content });
    }
  });

  return results.sort((a, b) => a.startLine - b.startLine);
}

export function getHeadingLevel(node: Heading): number {
  return node.depth;
}

export function getHeadingText(node: Heading): string {
  return node.children
    .filter((c): c is Text => c.type === "text")
    .map((c) => c.value)
    .join("");
}

export function getListItems(node: List): ListItem[] {
  return node.children;
}

export function getCodeBlockInfo(node: Code): { lang?: string; value: string } {
  return { lang: node.lang ?? undefined, value: node.value };
}

export function isFencedCodeBlock(node: Node): node is Code {
  return node.type === "code" && "lang" in node && !!node.lang;
}

export function getParagraphText(node: Paragraph): string {
  return node.children
    .filter((c): c is Text => c.type === "text")
    .map((c) => c.value)
    .join("");
}