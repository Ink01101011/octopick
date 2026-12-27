import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const file = fileURLToPath(new URL('./api.types.ts', import.meta.url));
const program = ts.createProgram([file], {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  noEmit: true,
  types: [],
});

test('public signatures are the ones written down', () => {
  const found = ts.getPreEmitDiagnostics(program).map((d) => {
    const line = d.file ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
    return `${d.file?.fileName ?? ''}:${line} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`;
  });
  assert.deepEqual(found, []);
});

const NAMES = {
  octopick: [
    'Backends', 'DeltaIndex', 'DocumentInput', 'Hit', 'PostingEntry', 'PostingTable', 'Projection', 'Route', 'RouteRequest',
    'Routed', 'RowTable', 'Run', 'WalkLimits', 'Walked', 'projectRuns', 'route',
  ],
  'octopick/files': ['Analyse', 'FileChange', 'FileHost', 'FileIndex', 'FileKind', 'FileOptions', 'FileStat', 'SkipReason'],
  'octopick/node': ['nodeFileHost'],
};

test('public names are the ones written down', () => {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  for (const [name, expected] of Object.entries(NAMES)) {
    const statement = source.statements.find((s) => ts.isImportDeclaration(s) && s.moduleSpecifier.text === name);
    const module = checker.getSymbolAtLocation(statement.moduleSpecifier);
    assert.deepEqual(checker.getExportsOfModule(module).map((s) => s.name).sort(), expected, name);
  }
});

test('the package exports these paths, its own package.json among them', () => {
  const manifest = createRequire(import.meta.url)('octopick/package.json');
  assert.deepEqual(manifest, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')));
  assert.deepEqual(Object.keys(manifest.exports), ['.', './files', './node', './package.json']);
});
