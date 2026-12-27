// prepublishOnly: stop `npm publish` of this folder unless the tree is clean and the version is not a prerelease.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const stop = (why) => {
  console.error('check-publish: not published: ' + why);
  process.exit(1);
};
const git = (...args) => {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).replace(/\n$/, '');
  } catch {
    return stop('git cannot say what the tree holds');
  }
};

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) stop(`version ${version} is not a release version`);
// A folder that only lies inside another repository would be judged by that one.
if (realpathSync(git('rev-parse', '--show-toplevel')) !== realpathSync(root)) stop('this folder is not the root of its repository');
const changed = git('status', '--porcelain', '--untracked-files=all');
if (changed !== '') stop('the tree is not clean:\n' + changed);
