const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = resolve(__dirname, '..');
const aliases = [
  'freighter',
  'VARIAL',
  ' Freighter (Varial) ',
  'Varial (Freighter)',
  'Varial (formerly Freighter)',
  ' FREIGHTER\t( VARIAL ) ',
  'freighter-varial',
  'varial_freighter',
  'freighter/varial',
];

// Load production modules; replace extension detection and browser services.
function setup(extraMocks = {}, extraGlobals = {}) {
  const mocks = { ...extraMocks };
  const cache = new Map();
  const values = new Map();
  const warnings = [];
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
  const load = (name) => {
    const base = resolve(root, name);
    const key = base.slice(root.length + 1);
    if (Object.hasOwn(mocks, key)) return { __esModule: true, ...mocks[key] };
    const file = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      resolve(base, 'index.ts'),
      resolve(base, 'index.tsx'),
    ].find(
      (candidate) => /\.(ts|tsx)$/.test(candidate) && existsSync(candidate),
    );
    assert.ok(file, `Missing module: ${name}`);
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    vm.runInNewContext(
      outputText,
      {
        module,
        exports: module.exports,
        require: (id) =>
          id.startsWith('.')
            ? load(resolve(dirname(file), id))
            : (mocks[id] ?? require(id)),
        console: { ...console, warn: (warning) => warnings.push(warning) },
        localStorage: storage,
        setTimeout,
        clearTimeout,
        ...extraGlobals,
      },
      { filename: file },
    );
    return module.exports;
  };
  const { SupportedWallet } = load('src/enums');
  for (const [file, exported, member] of [
    ['api', 'apiConfig', 'Api'],
    ['hot', 'hotConfig', 'Hot'],
    ['hana', 'hanaConfig', 'Hana'],
    ['rabet', 'rabetConfig', 'Rabet'],
    ['xbull', 'xBullConfig', 'Xbull'],
    ['albedo', 'albedoConfig', 'Albedo'],
    ['klever', 'kleverConfig', 'Klever'],
    ['lobstr', 'lobstrConfig', 'Lobstr'],
    ['onekey', 'onekeyConfig', 'Onekey'],
    ['bitget', 'bitgetConfig', 'Bitget'],
    ['ledger', 'ledgerConfig', 'Ledger'],
    ['trezor', 'trezorConfig', 'Trezor'],
    ['fordefi', 'fordefiConfig', 'Fordefi'],
    ['metamask', 'metamaskConfig', 'MetaMask'],
    ['cactuslink', 'cactusLinkConfig', 'CactusLink'],
    ['walletConnect', 'walletConnectConfig', 'WalletConnect'],
  ]) {
    mocks[`src/wallets/${file}`] = {
      [exported]: {
        name: SupportedWallet[member],
        isAvailable: async () => member === 'Rabet',
      },
    };
  }
  const registry = load('src/wallets');
  const freighter = load('src/wallets/freighter').freighterConfig;
  let detections = 0;
  freighter.isAvailable = async () => {
    detections++;
    return true;
  };
  return {
    load,
    mocks,
    storage,
    warnings,
    registry,
    freighter,
    SupportedWallet,
    helpers: load('src/utils/helpers'),
    mappedWallets: load('src/utils/loadWallets'),
    recentKey: load('src/constants/consts').RECENT_CONNECTION_METHODS,
    detections: () => detections,
  };
}

test('aliases resolve exactly and every other wallet retains its identity', () => {
  const app = setup();
  const { canonicalWalletName, resolveWalletName } = app.load(
    'src/utils/walletNames',
  );
  assert.equal(app.freighter.name, 'Freighter (Varial)');
  assert.equal(app.freighter.name, app.SupportedWallet.Freighter);
  for (const alias of aliases) {
    assert.equal(canonicalWalletName(alias), 'freighter');
    assert.equal(resolveWalletName(alias), app.freighter.name);
    assert.equal(app.registry.getWalletConfig(alias), app.freighter);
    assert.equal(
      app.registry.getWalletDisplayName(alias),
      'Freighter (Varial)',
    );
  }
  const names = Object.values(app.SupportedWallet);
  assert.equal(new Set(names.map(canonicalWalletName)).size, names.length);
  for (const name of names) {
    assert.equal(resolveWalletName(name.toUpperCase()), name);
    assert.equal(app.registry.getWalletConfig(name).name, name);
  }
  for (const unknown of [
    '',
    'freighterpro',
    'my-varial-wallet',
    'constructor',
  ]) {
    assert.equal(resolveWalletName(unknown), undefined);
    assert.equal(app.registry.getWalletConfig(unknown), undefined);
  }
});

test('all exclusion aliases skip detection and leave other wallets available', async () => {
  const app = setup();
  for (const alias of aliases) {
    const wallets = await app.mappedWallets.getMappedWallets([alias]);
    assert.deepEqual(
      Array.from(wallets, (wallet) => wallet.name),
      ['Rabet'],
    );
  }
  assert.equal(app.detections(), 0);
  assert.equal((await app.mappedWallets.getMappedWallets([])).length, 2);
  assert.equal(app.detections(), 1);
});

test('ordering accepts aliases, deduplicates them, and rejects unknown names', () => {
  const app = setup();
  const priority = app.helpers.validateOrderWallets([
    ...aliases,
    'Rabet',
    'unknown',
  ]);
  assert.deepEqual(Array.from(priority), ['freighter', 'rabet']);
  assert.equal(app.warnings.length, 1);
  const wallets = [app.registry.getWalletConfig('rabet'), app.freighter];
  for (const alias of aliases) {
    assert.deepEqual(
      Array.from(
        app.helpers.getSortedCheckedWallets(wallets, [alias]),
        (wallet) => wallet.name,
      ),
      ['Freighter (Varial)', 'Rabet'],
    );
  }
});

test('old recent-wallet aliases migrate without duplicate rows or lost priority', () => {
  const app = setup();
  app.storage.setItem(
    app.recentKey,
    JSON.stringify([
      'Varial',
      'Freighter',
      'Rabet',
      'Varial (formerly Freighter)',
    ]),
  );
  const sorted = app.helpers.getSortedCheckedWallets(
    [app.registry.getWalletConfig('rabet'), app.freighter],
    ['Rabet', 'varial'],
  );
  assert.deepEqual(
    Array.from(sorted, (wallet) => [wallet.name, wallet.isRecent]),
    [
      ['Freighter (Varial)', true],
      ['Rabet', false],
    ],
  );
  app.helpers.setRecentConnectionMethod(app.freighter.name);
  assert.deepEqual(JSON.parse(app.storage.getItem(app.recentKey)), [
    'Freighter (Varial)',
    'Rabet',
  ]);
  for (const malformed of ['null', '{}', 'invalid', '[null,42]']) {
    app.storage.setItem(app.recentKey, malformed);
    assert.deepEqual(Array.from(app.helpers.getRecentConnectionMethod()), []);
  }
});

test('signing resolves old and new names with or without wallet detection', () => {
  const app = setup();
  for (const alias of aliases) {
    for (const available of [[], [app.freighter]]) {
      assert.equal(
        app.registry.getSigningWallet(
          { authMethod: 'wallet', authValue: alias },
          available,
        ),
        app.freighter,
      );
    }
  }
  const detected = { ...app.freighter, name: 'Freighter' };
  assert.equal(
    app.registry.getSigningWallet(
      { authMethod: 'wallet', authValue: 'varial' },
      [detected],
    ),
    detected,
  );
  assert.equal(
    app.registry.getSigningWallet(
      { authMethod: 'wallet', authValue: 'unknown' },
      [],
    ),
    undefined,
  );
  assert.equal(
    app.registry.getSigningWallet(
      { authMethod: 'email', authValue: 'varial' },
      [],
    ),
    app.registry.getWalletConfig('API'),
  );
});

test('createConfig normalizes aliases through both exclusion filters', async () => {
  const body = {
    appendChild(child) { child.parentNode = this; },
  };
  const document = {
    body,
    readyState: 'complete',
    createElement: () => ({ attachShadow: () => ({ append() {} }) }),
  };
  body.ownerDocument = document;
  const app = setup(
    {
      'react-dom/client': { createRoot: () => ({ render() {} }) },
      'src/components/Provider': { Provider: () => null },
      'src/tailwind.css': { default: '' },
      'src/assets/fonts/Manrope.woff2': { default: '' },
      'src/utils/themeInheritance': { configureThemeInheritance: () => ({}) },
      'src/utils/initializeTrezor': {},
      'src/utils/initializeWalletConnect': {},
      'src/utils/api': { authenticateAppId: async () => ({ isValid: true }) },
      'src/utils/socialLogin': { getEnabledSocials() {} },
    },
    {
      document,
      window: { addEventListener() {} },
    },
  );
  const state = {
    setConfig(config) {
      this.config = config;
    },
    setWallets(wallets) {
      this.wallets = wallets;
    },
    setIsReady() {},
    setStellar() {},
    setApiResponse() {},
  };
  // createConfig destructures these callbacks, just like the real store.
  for (const key of Object.keys(state)) state[key] = state[key].bind(state);
  app.mocks['src/store'] = { getState: () => state };
  const { createConfig } = app.load('src/exports/createConfig');
  createConfig({
    appId: 'test',
    excludeWallets: aliases,
    orderWallets: aliases,
  });
  await new Promise(setImmediate);
  assert.deepEqual(Array.from(state.config.excludeWallets), ['freighter']);
  assert.deepEqual(Array.from(state.config.orderWallets), ['freighter']);
  assert.deepEqual(
    Array.from(state.wallets, (wallet) => wallet.name),
    ['Rabet'],
  );
  createConfig({ appId: 'test', excludeWallets: [], orderWallets: ['varial'] });
  await new Promise(setImmediate);
  assert.deepEqual(
    Array.from(state.wallets, (wallet) => wallet.name),
    ['Freighter (Varial)', 'Rabet'],
  );
});

test('picker, waiting, failure, logo, and retry use the same wallet for every alias', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const connections = [];
  let retry;
  const app = setup({
    'src/utils/api': {},
    'src/utils/initializeWalletConnect': {},
    'src/components/CDNImage': { default: () => null },
    'src/components/Button': {
      default: ({ onClick, children }) => {
        retry = onClick;
        return React.createElement('button', null, children);
      },
    },
    'src/stellar/processes/connectWalletProcess': {
      default: (_, wallet) => connections.push(wallet),
    },
    ...Object.fromEntries(
      [
        'signMessageProcess',
        'signAuthEntryProcess',
        'sendTransactionProcess',
      ].map((process) => [
        `src/stellar/processes/${process}`,
        { default() {} },
      ]),
    ),
  });
  const state = {
    config: {
      appearance: app.load('src/constants/themes').defaultLightTheme,
      loginMethods: ['wallet'],
    },
    wallets: [app.freighter],
    showAllWallets: false,
    user: { authMethod: 'wallet', authValue: app.freighter.name },
    waitingStatus: 'login',
  };
  app.mocks['src/store'] = { useAppStore: (selector) => selector(state) };
  app.mocks['src/hooks/useLang'] = {
    useLang:
      () =>
      (key, vars = {}) =>
        app.helpers.translate(key, 'en', vars),
  };
  const render = (name) =>
    renderToStaticMarkup(React.createElement(app.load(name).default));
  for (const walletOnly of [false, true]) {
    state.walletOnlyOnboarding = walletOnly;
    assert.match(render('src/pages/Onboarding'), />Freighter \(Varial\)</);
  }
  const logo = app.load('src/utils/walletLogos').default;
  for (const alias of aliases) {
    state.user.authValue = alias;
    assert.match(renderToStaticMarkup(logo(alias, false)), /<svg/);
    for (const status of [
      'login',
      'signMessage',
      'signAuthEntry',
      'sendTransaction',
    ]) {
      state.waitingStatus = status;
      assert.match(render('src/pages/Waiting'), /Freighter \(Varial\)/);
      if (status !== 'login')
        assert.match(render('src/pages/Failed'), /Freighter \(Varial\)/);
    }
    state.waitingStatus = 'login';
    render('src/pages/Failed');
    retry();
    assert.equal(connections.at(-1), app.freighter);
  }
  assert.equal(connections.length, aliases.length);
  assert.equal(logo('unknown', false), null);
});

test('network checks resolve stored aliases before requesting the wallet network', async () => {
  const effects = [];
  const switches = [];
  let interval;
  const app = setup(
    {
      react: {
        useEffect: (effect) => effects.push(effect),
        useState: () => [false, () => {}],
      },
      'src/exports/utils': {
        internalSwitchNetwork: (network) => switches.push(network),
      },
    },
    {
      setInterval: (callback) => {
        interval = callback;
        return 1;
      },
      clearInterval() {},
    },
  );
  let networkCalls = 0;
  app.freighter.getNetwork = async () => {
    networkCalls++;
    return { passphrase: 'wallet-network' };
  };
  const state = {
    authState: { isAuthenticated: true },
    config: { networks: ['wallet-network'] },
    stellar: { activeNetwork: 'previous-network' },
    modal: { isOpen: false },
    user: { authMethod: 'wallet', authValue: '' },
  };
  app.load('src/hooks/useCheckWalletNetwork').default(state);
  const cleanup = effects[0]();
  for (const alias of aliases) {
    state.user.authValue = alias;
    interval();
    await new Promise(setImmediate);
  }
  assert.equal(networkCalls, aliases.length);
  assert.deepEqual(
    switches,
    aliases.map(() => 'wallet-network'),
  );
  state.user.authValue = 'unknown';
  interval();
  await new Promise(setImmediate);
  assert.equal(networkCalls, aliases.length);
  cleanup();
});
