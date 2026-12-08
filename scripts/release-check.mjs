// Before publishing: the version in package.json has a section in CHANGELOG.md, and, when run for a tag
// (GITHUB_REF_NAME), that section is not still marked Unreleased.
import { readFile } from 'node:fs/promises';

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const changelog = await readFile(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const heading = changelog.split('\n').find(line => line.startsWith(`## [${version}]`));
if (!heading) {
  console.error(`CHANGELOG.md has no "## [${version}]" section.`);
  process.exit(1);
}
if (process.env.GITHUB_REF_NAME && /unreleased/i.test(heading)) {
  console.error(`CHANGELOG.md still marks ${version} as Unreleased; give it the release date first.`);
  process.exit(1);
}
console.log(`CHANGELOG.md: ${heading.slice(3)}`);
