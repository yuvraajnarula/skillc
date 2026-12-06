const template = `console.error(\`[skillc] Running skill: {{skillName}}\`);`;
console.log('Before:', template);
const result = template.replace('{{skillName}}', 'test-skill');
console.log('After:', result);