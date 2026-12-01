// Generates lib/db/schema.ts from lib/db/schema.sql (so the SQL is bundled on Vercel).
// Run:  npm run schema
import { readFileSync, writeFileSync } from 'node:fs';
const sql = readFileSync('lib/db/schema.sql', 'utf8');
if (sql.includes('`') || sql.includes('${')) throw new Error('schema.sql must not contain backticks or ${');
writeFileSync('lib/db/schema.ts', `// GENERATED from lib/db/schema.sql by \`npm run schema\`. Do not edit by hand.\nexport const SCHEMA_SQL = \`\n${sql}\`;\n`);
console.log('wrote lib/db/schema.ts');
