import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  access,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import ts from 'typescript';

const project = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(
  await readFile(path.join(project, 'package.json'), 'utf8'),
);

test('the tarball includes both runtime entry points and consumer types retain editor hints', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'blux-packed-types-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const modules = path.join(root, 'node_modules');
  await mkdir(modules);
  const packageDir = path.join(modules, pkg.name);
  await mkdir(packageDir, { recursive: true });
  const packages = JSON.parse(
    execFileSync(
      'npm',
      [
        'pack',
        '--ignore-scripts',
        '--no-dry-run',
        '--json',
        '--pack-destination',
        root,
      ],
      { cwd: project, encoding: 'utf8' },
    ),
  );
  const packed = Array.isArray(packages) ? packages[0] : packages[pkg.name];
  assert.ok(packed?.filename, `npm pack returns a tarball for ${pkg.name}`);
  execFileSync('tar', [
    '-xzf',
    path.join(root, packed.filename),
    '-C',
    packageDir,
    '--strip-components=1',
  ]);
  const entryPoints = pkg.exports['.'];
  for (const entryPoint of [entryPoints.import, entryPoints.require]) {
    await access(path.join(packageDir, entryPoint));
  }
  assert.equal(path.extname(entryPoints.require), '.cjs');
  const dependencies = path.join(project, 'node_modules');
  for (const entry of await readdir(dependencies, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    if (entry.name.startsWith('@')) {
      await mkdir(path.join(modules, entry.name), { recursive: true });
      for (const child of await readdir(path.join(dependencies, entry.name))) {
        if (`${entry.name}/${child}` === pkg.name) continue;
        await symlink(
          path.join(dependencies, entry.name, child),
          path.join(modules, entry.name, child),
        );
      }
    } else {
      await symlink(
        path.join(dependencies, entry.name),
        path.join(modules, entry.name),
      );
    }
  }
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({ type: 'module' }),
  );
  const file = path.join(root, 'app.tsx');
  const contractTypes = (
    await readFile(
      path.join(project, 'tests/contract-return-types.test.ts'),
      'utf8',
    )
  ).replace("from '../dist'", `from '${pkg.name}'`);
  const react = pkg.name === '@bluxcc/react';
  let source = react
    ? `
import { BluxProvider, useLoginOAuth, useLoginEmail, useLoginSms,
  useLoginPasskey, useLoginWallet } from '@bluxcc/react';
import type { IUser } from '@bluxcc/core';
const provider = <BluxProvider config={{ appId: 'demo' }}>Hello</BluxProvider>;
// @ts-expect-error appId is required
const invalid = <BluxProvider config={{}}>Hello</BluxProvider>;
`
    : `
import { createConfig, getState, type IConfig, type IWalletNames } from '@bluxcc/core';
const config: IConfig = { appId: 'demo' };
createConfig({ appId: 'demo' });
const walletNames: string[] = ['freighter', 'ledger', 'bitget', 'onekey', 'walletconnect'];
createConfig({ appId: 'demo', excludeWallets: walletNames, orderWallets: walletNames });
const inferredConfig = { appId: 'demo', excludeWallets: ['freighter'] };
createConfig(inferredConfig);
const namedConfig: IConfig = { appId: 'demo', excludeWallets: walletNames };
createConfig(namedConfig);
const canonicalWallets: IWalletNames = ['freighter', 'lobstr', 'trezor', 'metamask'];
const walletAliases: IWalletNames = ['varial', 'Freighter (Varial)'];
createConfig({ appId: 'demo', excludeWallets: walletAliases, orderWallets: walletAliases });
createConfig({ appId: 'demo', excludeWallets: canonicalWallets });
const storedWallets: IWalletNames = getState().config.excludeWallets;
createConfig({ appId: 'demo', excludeWallets: ['Freighter', ' Wallet Connect ', 'Cactus Link'] });
createConfig({ appId: 'demo', excludeWallets: ['ledger', 'bitget', 'onekey', 'walletconnect'] });
createConfig({ appId: 'demo', excludeWallets: [] });
// @ts-expect-error excludeWallets must be an array
createConfig({ appId: 'demo', excludeWallets: 'freighter' });
// @ts-expect-error wallet names must be strings
createConfig({ appId: 'demo', excludeWallets: [123] });
// @ts-expect-error typed configs also reject non-string names
const invalidWalletConfig: IConfig = { appId: 'demo', excludeWallets: [null] };
// @ts-expect-error appId is required
createConfig({});
`;
  source += '\n' + contractTypes;
  if (react) {
    for (const hook of [
      'useLoginOAuth',
      'useLoginEmail',
      'useLoginSms',
      'useLoginPasskey',
      'useLoginWallet',
    ]) {
      source += `
type ${hook}Options = NonNullable<Parameters<typeof ${hook}>[0]>;
type ${hook}User = Parameters<NonNullable<${hook}Options['onSuccess']>>[0];
type ${hook}Callback = Expect<Equal<${hook}User, IUser>>;
type ${hook}Data = Expect<Equal<ReturnType<typeof ${hook}>['data'], IUser | undefined>>;
`;
    }
  }
  await writeFile(file, source);

  const base = {
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    esModuleInterop: true,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
  };
  for (const [module, moduleResolution] of [
    [ts.ModuleKind.ESNext, ts.ModuleResolutionKind.Bundler],
    [ts.ModuleKind.ESNext, ts.ModuleResolutionKind.Node10],
    [ts.ModuleKind.NodeNext, ts.ModuleResolutionKind.NodeNext],
  ]) {
    const program = ts.createProgram([file], {
      ...base,
      module,
      moduleResolution,
    });
    assert.deepEqual(
      ts
        .getPreEmitDiagnostics(program)
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
      [],
    );
  }

  const service = ts.createLanguageService({
    getCompilationSettings: () => ({
      ...base,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    }),
    getScriptFileNames: () => [file],
    getScriptVersion: () => '1',
    getScriptSnapshot: (name) =>
      ts.sys.fileExists(name)
        ? ts.ScriptSnapshot.fromString(ts.sys.readFile(name))
        : undefined,
    getCurrentDirectory: () => root,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  });
  t.after(() => service.dispose());
  const position = react
    ? source.indexOf('<BluxProvider') + 1
    : source.indexOf('createConfig({');
  const hover = ts.displayPartsToString(
    service.getQuickInfoAtPosition(file, position)?.displayParts,
  );
  assert.match(hover, /appId: string/, 'hover lists config fields');
  assert.match(
    hover,
    /appName\?: string/,
    'hover lists optional config fields',
  );
  const marker = react ? 'config={{ ' : 'createConfig({ ';
  const completionPos = source.indexOf(marker) + marker.length;
  const completions = service.getCompletionsAtPosition(file, completionPos, {});
  const appId = completions?.entries.find((entry) => entry.name === 'appId');
  assert.ok(appId, 'config autocomplete offers appId');
  const details = service.getCompletionEntryDetails(
    file,
    completionPos,
    'appId',
    {},
    appId.source,
    undefined,
    appId.data,
  );
  assert.match(
    ts.displayPartsToString(details?.documentation),
    /Your Blux app id/,
  );
  if (!react) {
    const walletMarker = "excludeWallets: ['Freighter";
    const walletPosition = source.indexOf(walletMarker) + walletMarker.length;
    const walletCompletions = service.getCompletionsAtPosition(
      file,
      walletPosition,
      {},
    );
    assert.ok(
      walletCompletions?.entries.some((entry) => entry.name === 'freighter'),
      'excludeWallets retains canonical wallet name suggestions',
    );
  }
});
