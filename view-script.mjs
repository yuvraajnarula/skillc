import { readFileSync } from 'fs';
const content = readFileSync('output/skills/code-review/scripts/run.mjs', 'utf-8');
const lines = content.split('\n');
for (let i = 120; i < 160; i++) {
  console.log(`${i}: ${lines[i]}`);
}