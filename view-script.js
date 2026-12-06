const fs = require('fs');
const content = fs.readFileSync('output/skills/code-review/scripts/run.mjs', 'utf-8');
const lines = content.split('\n');
for (let i = 200; i < 350; i++) {
  console.log(`${i}: ${lines[i]}`);
}