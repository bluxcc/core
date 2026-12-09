const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = resolve(__dirname, '..');
const JWT_KEY = '__BLUX__JWT_STORE';
const SESSION_KEY = '__BLUX__RECENT_LOGIN_CONFIG';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

function reopenedStorage(storage) {
  const disk = memoryStorage();
  disk.setItem(JWT_KEY, storage.getItem(JWT_KEY));
  disk.setItem(
    SESSION_KEY,
    JSON.stringify({
      ...JSON.parse(storage.getItem(SESSION_KEY)),
      timestamp: Date.now() - 8 * 60 * 60 * 1000,
    }),
  );
  return disk;
}

// Run the production store, login drivers, and API client. Only browser storage,
// HTTP responses, and unrelated wallet/UI services are replaced. A new loader
// with the same storage models a full page reload, not just a state reset.
function setup({
  storage = memoryStorage(),
  method = 'email',
  appId = 'app-one',
  browser = true,
  walletName = 'Freighter',
  signedMessage = true,
  nativeRabet = false,
  ready = true,
  validated = true,
} = {}) {
  const requests = [];
  const walletCalls = { connect: 0, sign: 0 };
  const wallet = {
    name: walletName,
    authenticateWithSignedMessage: signedMessage,
    connect: async () => {
      walletCalls.connect++;
      return 'GWALLET';
    },
    signMessage: async () => {
      walletCalls.sign++;
      return 'signed-proof';
    },
    signTransaction: async () => {
      walletCalls.sign++;
      return 'signed-challenge-xdr';
    },
  };
  const browserWindow = nativeRabet
    ? {
        rabet: {
          connect: async () => {
            walletCalls.connect++;
            return { publicKey: 'GWALLET' };
          },
          signMessage: async () => {
            walletCalls.sign++;
            return { message: 'signed-proof' };
          },
        },
      }
    : {};
  let response = async ({ url }) =>
    url.endsWith('/auth/code')
      ? {
          status: 200,
          result: 'session-token',
        }
      : url.endsWith('/auth')
        ? {
            status: 200,
            result: {
              challenge: 'login-challenge',
              challenge_xdr: 'login-challenge-xdr',
              network_passphrase: 'configured-network',
            },
          }
        : {
            status: 200,
            result: {
              public_key: 'GUSER',
              auth_method: method,
              auth_value:
                method === 'wallet'
                  ? walletName.toLowerCase()
                  : `${method}-user`,
              ...(method === 'wallet' ? { wallet: 'GWALLET' } : {}),
            },
          };
  const mocks = {
    'src/exports/exportedStore': { syncExportedStore() {} },
    'src/utils/helpers': {
      fetcher: async (url, options) => {
        const request = { url, options };
        requests.push(request);
        return response(request);
      },
      timeout: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      getWalletNetwork: async () => 'wallet-network',
      setRecentConnectionMethod() {},
    },
    'src/utils/socialLogin': { canonicalSocialName: (name) => name },
    'src/utils/passkey': {},
    'src/wallets': { walletsConfig: { [walletName]: wallet } },
    'src/stellar/handleSignAuthEntry': { default() {} },
    'src/stellar/handleTransactionSigning': { default() {} },
    'src/stellar/getTransactionDetails': { default() {} },
    'src/utils/preloadImages': { preloadLogos() {} },
    'src/utils/preloadAssetMeta': { preloadAssetMeta() {} },
    'src/exports': {},
    'src/exports/createConfig': {},
  };
  const overrides = new Map(
    Object.entries(mocks).map(([name, value]) => [
      resolve(root, name),
      { __esModule: true, ...value },
    ]),
  );
  const cache = new Map();
  function load(name) {
    const base = resolve(root, name);
    if (overrides.has(base)) return overrides.get(base);
    if (base.endsWith('.css')) return {};
    const file = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      resolve(base, 'index.ts'),
    ].find(
      (candidate) => /\.(ts|tsx)$/.test(candidate) && existsSync(candidate),
    );
    assert.ok(file, `Missing module ${name}`);
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    });
    vm.runInNewContext(
      outputText,
      {
        module,
        exports: module.exports,
        require: (dependency) =>
          dependency.startsWith('.')
            ? load(resolve(dirname(file), dependency))
            : require(dependency),
        console,
        setTimeout,
        clearTimeout,
        URL,
        URLSearchParams,
        ...(browser ? { window: browserWindow, localStorage: storage } : {}),
      },
      { filename: file },
    );
    return module.exports;
  }
  if (nativeRabet) {
    Object.assign(wallet, load('src/wallets/rabet').rabetConfig);
  }
  const store = load('src/store');
  store.setState((state) => ({
    ...state,
    config: {
      ...state.config,
      appId,
      loginMethods: ['wallet', 'email', 'sms', 'passkey'],
    },
    apiResponse: validated
      ? { isValid: true, terms: '', privacyPolicy: '' }
      : undefined,
    authState: { isReady: ready, isAuthenticated: false },
    stellar: { activeNetwork: 'configured-network' },
  }));
  const session = load('src/utils/sessionJwt');
  const login = load('src/stellar/processes/continueLoginProcess');
  return {
    storage,
    store,
    session,
    login,
    load,
    requests,
    wallet,
    walletCalls,
    respond(fn) {
      response = fn;
    },
    async authenticate(jwt = 'session-token') {
      if (method === 'wallet') {
        return load('src/stellar/processes/connectWalletProcess').default(
          store.getState(),
          wallet,
          { headless: true },
        );
      }
      await load('src/stellar/processes/hydrateUserFromJwt').hydrateUserFromJwt(
        jwt,
        method,
        `${method}-user`,
      );
      login.completeLoginProcess();
    },
    startup() {
      load('src/index');
    },
  };
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

for (const method of [
  'email',
  'sms',
  'google',
  'apple',
  'twitter',
  'passkey',
  'telegram',
  'discord',
  'meta',
  'github',
  'farcaster',
  'tiktok',
  'linkedin',
  'twitch',
  'kick',
  'spotify',
  'instagram',
  'microsoft',
  'gitlab',
  'steam',
]) {
  test(`${method} login persists and automatically restores after a page reload`, async () => {
    const first = setup({ method });
    await first.authenticate();
    assert.equal(first.storage.getItem(JWT_KEY), 'session-token');

    const reloaded = setup({ storage: first.storage, method });
    reloaded.startup();
    await nextTurn();
    assert.equal(reloaded.store.getState().authState.isAuthenticated, true);
    assert.equal(reloaded.session.getJwt(), 'session-token');
    assert.equal(reloaded.store.getState().user.authMethod, method);
    assert.equal(
      reloaded.store.getState().user.walletPassphrase,
      'configured-network',
    );
    assert.equal(reloaded.store.getState().modal.isOpen, false);
    assert.equal(reloaded.requests.length, 1);
    assert.equal(
      reloaded.requests[0].options.headers.Authorization,
      'Bearer session-token',
    );

    const reopened = setup({ storage: reopenedStorage(first.storage), method });
    reopened.startup();
    await nextTurn();
    assert.equal(reopened.store.getState().authState.isAuthenticated, true);
    assert.equal(reopened.store.getState().user.address, 'GUSER');
    assert.equal(reopened.session.getJwt(), 'session-token');
  });
}

test('terms acceptance is required before saving the session', async () => {
  const app = setup();
  app.store
    .getState()
    .setApiResponse({ isValid: true, terms: 'terms', privacyPolicy: '' });
  await app
    .load('src/stellar/processes/hydrateUserFromJwt')
    .hydrateUserFromJwt('pending-token', 'email');
  app.login.default();
  assert.equal(app.session.getJwt(), undefined);
  assert.equal(app.storage.getItem(JWT_KEY), null);
  assert.equal(app.storage.getItem(SESSION_KEY), null);
  assert.equal(app.store.getState().modal.route, 'ACCEPT_TERMS_AND_PRIVACY');
  app.login.completeLoginProcess();
  assert.equal(app.storage.getItem(JWT_KEY), 'pending-token');
});

test('rejecting terms removes both the pending and previous saved session', async () => {
  const app = setup();
  await app.authenticate();
  await app
    .load('src/stellar/processes/hydrateUserFromJwt')
    .hydrateUserFromJwt('pending-token', 'email');
  app.login.rejectLoginProcess();
  assert.equal(app.session.getJwt(), undefined);
  assert.equal(app.storage.getItem(JWT_KEY), null);
  assert.equal(app.storage.getItem(SESSION_KEY), null);
});

for (const action of ['store', 'public']) {
  test(`${action} logout clears storage and prevents re-login after reload`, async () => {
    const app = setup();
    await app.authenticate();
    if (action === 'store') app.store.getState().logoutAction();
    else app.load('src/exports/blux').blux.logout();
    assert.equal(app.session.getJwt(), undefined);
    assert.equal(app.storage.getItem(JWT_KEY), null);
    assert.equal(app.storage.getItem(SESSION_KEY), null);
    const reloaded = setup({ storage: app.storage });
    await assert.rejects(
      reloaded.load('src/exports/loginMethods')._login(true),
      /No saved session/,
    );
    assert.equal(reloaded.requests.length, 0);
  });
}

for (const status of [401, 403, 404]) {
  test(`API status ${status} rejects and forgets the saved session`, async () => {
    const first = setup();
    await first.authenticate();
    const app = setup({ storage: first.storage });
    app.respond(async () => ({ status }));
    const restored = await app
      .load('src/utils/checkRecentLogins')
      .checkRecentLogins();
    assert.equal(restored, false);
    assert.equal(app.session.getJwt(), undefined);
    assert.equal(app.store.getState().user, undefined);
    assert.equal(app.storage.getItem(JWT_KEY), null);
    assert.equal(app.storage.getItem(SESSION_KEY), null);
  });
}

for (const failure of ['network', 429, 500]) {
  test(`temporary ${failure} failure preserves credentials for the next reload`, async () => {
    const first = setup();
    await first.authenticate();
    const app = setup({ storage: first.storage });
    app.respond(async () => {
      if (failure === 'network') throw new Error('offline');
      return { status: failure };
    });
    assert.equal(
      await app.load('src/utils/checkRecentLogins').checkRecentLogins(),
      false,
    );
    assert.equal(app.session.getJwt(), undefined);
    assert.equal(app.storage.getItem(JWT_KEY), 'session-token');
    const retry = setup({ storage: app.storage });
    assert.equal(
      await retry.load('src/utils/checkRecentLogins').checkRecentLogins(),
      true,
    );
  });
}

test('a saved session remains usable beyond the old 40-minute reconnect window', async () => {
  const app = setup();
  await app.authenticate();
  const record = JSON.parse(app.storage.getItem(SESSION_KEY));
  record.timestamp = Date.now() - 4 * 60 * 60 * 1000;
  app.storage.setItem(SESSION_KEY, JSON.stringify(record));
  const reloaded = setup({ storage: app.storage });
  assert.equal(
    await reloaded.load('src/utils/checkRecentLogins').checkRecentLogins(),
    true,
  );
});

test('sessions from a different appId on the same origin are not restored', async () => {
  const app = setup();
  await app.authenticate();
  const other = setup({ storage: app.storage, appId: 'app-two' });
  assert.equal(
    await other.load('src/utils/checkRecentLogins').checkRecentLogins(),
    false,
  );
  assert.equal(other.requests.length, 0);
  assert.equal(other.session.getJwt(), undefined);
});

test('logout during API validation cancels the pending restore', async () => {
  const first = setup();
  await first.authenticate();
  const app = setup({ storage: first.storage });
  const pending = deferred();
  app.respond(() => pending.promise);
  const restore = app.load('src/utils/checkRecentLogins').checkRecentLogins();
  assert.equal(app.session.getJwt(), undefined);
  app.store.getState().logoutAction();
  pending.resolve({
    status: 200,
    result: {
      public_key: 'GUSER',
      auth_method: 'email',
      auth_value: 'email-user',
    },
  });
  assert.equal(await restore, false);
  assert.equal(app.session.getJwt(), undefined);
  assert.equal(app.storage.getItem(JWT_KEY), null);
});

test('logout from an auth subscriber does not save the restored session again', async () => {
  const first = setup({ method: 'wallet' });
  await first.authenticate();
  const app = setup({ storage: first.storage, method: 'wallet' });
  const unsubscribe = app.session.subscribeSession(() => {
    if (app.session.getJwt()) app.store.getState().logoutAction();
  });
  assert.equal(
    await app.load('src/utils/checkRecentLogins').checkRecentLogins(),
    false,
  );
  unsubscribe();
  assert.equal(app.store.getState().authState.isAuthenticated, false);
  assert.equal(app.storage.getItem(JWT_KEY), null);
  assert.equal(app.storage.getItem(SESSION_KEY), null);
});

test('logout from an auth subscriber also cancels a freshly accepted login', async () => {
  const app = setup();
  const unsubscribe = app.session.subscribeSession(() => {
    if (app.session.getJwt()) app.store.getState().logoutAction();
  });
  await app.authenticate();
  unsubscribe();
  assert.equal(app.store.getState().authState.isAuthenticated, false);
  assert.equal(app.storage.getItem(JWT_KEY), null);
  assert.equal(app.storage.getItem(SESSION_KEY), null);
});

test('interactive login waits for startup restoration instead of opening onboarding', async () => {
  const first = setup();
  await first.authenticate();
  const app = setup({ storage: first.storage });
  const pending = deferred();
  app.respond(() => pending.promise);
  const driver = app.load('src/exports/loginMethods');
  const silent = driver._login(true);
  const interactive = driver.login();
  await nextTurn();
  assert.equal(app.store.getState().modal.isOpen, false);
  pending.resolve({
    status: 200,
    result: {
      public_key: 'GUSER',
      auth_method: 'email',
      auth_value: 'email-user',
    },
  });
  assert.equal((await silent).address, 'GUSER');
  assert.equal((await interactive).address, 'GUSER');
  assert.equal(app.store.getState().login, undefined);
});

test('parallel restore calls share validation and emit login once', async () => {
  const first = setup();
  await first.authenticate();
  const app = setup({ storage: first.storage });
  let events = 0;
  app.store.getState().emitter.on('blux:logged_in', () => {
    events++;
  });
  const { checkRecentLogins } = app.load('src/utils/checkRecentLogins');
  const results = await Promise.all([checkRecentLogins(), checkRecentLogins()]);
  assert.deepEqual(results, [true, true]);
  assert.equal(app.requests.length, 1);
  assert.equal(events, 1);
});

test('a new login supersedes an API restore still in flight', async () => {
  const first = setup();
  await first.authenticate();
  const app = setup({ storage: first.storage });
  const pending = deferred();
  app.respond(() => pending.promise);
  const restore = app.load('src/utils/checkRecentLogins').checkRecentLogins();
  app.store.setState((state) => ({
    ...state,
    auth: { JWT: 'new-token', isAuthenticated: true },
    user: {
      address: 'GNEW',
      authMethod: 'email',
      authValue: 'new-user',
      walletPassphrase: '',
    },
    authState: { ...state.authState, isAuthenticated: true },
  }));
  app
    .load('src/utils/checkRecentLogins')
    .setRecentLoginConfig('email', 'new-user');
  pending.resolve({
    status: 200,
    result: {
      public_key: 'GOLD',
      auth_method: 'email',
      auth_value: 'old-user',
    },
  });
  assert.equal(await restore, false);
  assert.equal(app.session.getJwt(), 'new-token');
  assert.equal(app.store.getState().user.address, 'GNEW');
  assert.equal(app.storage.getItem(JWT_KEY), 'new-token');
});

test('interactive login opens onboarding when no session can be restored', async () => {
  const app = setup();
  const driver = app.load('src/exports/loginMethods');
  const silent = driver._login(true);
  const silentFailure = assert.rejects(silent, /No saved session/);
  const interactive = driver.login();
  const interactiveFailure = assert.rejects(interactive, /cancelled/);
  await nextTurn();
  await silentFailure;
  assert.equal(app.store.getState().modal.isOpen, true);
  app.login.rejectLoginProcess('Login cancelled');
  await interactiveFailure;
});

test('malformed storage is discarded without breaking startup', async () => {
  const app = setup();
  app.storage.setItem(SESSION_KEY, '{broken');
  app.storage.setItem(JWT_KEY, 'old-token');
  assert.equal(
    await app.load('src/utils/checkRecentLogins').checkRecentLogins(),
    false,
  );
  assert.equal(app.storage.getItem(JWT_KEY), null);
});

test('blocked localStorage does not prevent a fresh login or logout', async () => {
  const blocked = () => {
    throw new Error('storage denied');
  };
  const app = setup({
    storage: { getItem: blocked, setItem: blocked, removeItem: blocked },
  });
  await app.authenticate();
  assert.equal(app.session.getJwt(), 'session-token');
  assert.doesNotThrow(() => app.store.getState().logoutAction());
  assert.equal(app.session.getJwt(), undefined);
});

test('SSR can read hooks and skip restoration without browser storage', async () => {
  const app = setup({ browser: false });
  assert.equal(app.session.getJwt(), undefined);
  assert.equal(
    await app.load('src/utils/checkRecentLogins').checkRecentLogins(),
    false,
  );
});

for (const walletName of [
  'Freighter',
  'MetaMask',
  'Rabet',
  'xBull',
  'LOBSTR',
  'Hana',
  'Albedo',
  'Hot',
  'Klever',
  'Bitget',
  'Onekey',
  'Fordefi',
  'Trezor',
  'Wallet Connect',
  'Ledger',
  'Cactus Link',
]) {
  test(`${walletName} restores the verified external wallet without reconnecting`, async () => {
    const first = setup({
      method: 'wallet',
      walletName,
      signedMessage: !['Ledger', 'Trezor'].includes(walletName),
      nativeRabet: walletName === 'Rabet',
    });
    await first.authenticate();
    assert.equal(first.walletCalls.connect, 1);
    assert.equal(first.walletCalls.sign, 1);
    assert.equal(first.storage.getItem(JWT_KEY), 'session-token');
    const app = setup({ storage: first.storage, method: 'wallet', walletName });
    // Availability detection may miss a locked or still-loading extension.
    app.wallet.connect = async () => {
      throw new Error('Wallet is locked');
    };
    app.startup();
    await nextTurn();
    assert.equal(app.store.getState().authState.isAuthenticated, true);
    assert.equal(app.session.getJwt(), 'session-token');
    assert.equal(app.store.getState().user.address, 'GWALLET');
    assert.equal(app.store.getState().user.authValue, walletName);
    assert.equal(
      app.store.getState().user.walletPassphrase,
      'configured-network',
    );
    assert.equal(app.store.getState().modal.isOpen, false);
    assert.equal(app.requests.length, 1);
    assert.ok(app.requests[0].url.endsWith('/users'));
    assert.equal(app.walletCalls.connect, 0);
    assert.equal(app.walletCalls.sign, 0);

    const reopened = setup({
      storage: reopenedStorage(first.storage),
      method: 'wallet',
      walletName,
    });
    reopened.startup();
    await nextTurn();
    assert.equal(reopened.store.getState().user?.address, 'GWALLET');
    assert.equal(reopened.session.getJwt(), 'session-token');
    assert.equal(reopened.walletCalls.connect, 0);
    assert.equal(reopened.walletCalls.sign, 0);
  });
}

for (const method of [
  'wallet',
  'email',
  'sms',
  'passkey',
  'google',
  'telegram',
]) {
  test(`${method} restores while wallet detection is still pending`, async () => {
    const first = setup({ method, walletName: 'Rabet' });
    await first.authenticate();
    const app = setup({
      storage: first.storage,
      method,
      walletName: 'Rabet',
      ready: false,
    });
    app.startup();
    await nextTurn();
    const restoredBeforeDetection =
      app.store.getState().authState.isAuthenticated;
    // Let older startup implementations finish too, so this regression fails
    // on an assertion rather than leaving a readiness poll running forever.
    app.store.getState().setIsReady(true);
    await new Promise((resolve) => setTimeout(resolve, 75));
    assert.equal(restoredBeforeDetection, true);
    assert.equal(app.session.getJwt(), 'session-token');
    assert.equal(app.walletCalls.connect, 0);
    assert.equal(app.walletCalls.sign, 0);
  });
}

test('startup still waits for appId validation before restoring a saved wallet', async () => {
  const first = setup({ method: 'wallet' });
  await first.authenticate();
  const app = setup({
    storage: first.storage,
    method: 'wallet',
    validated: false,
  });
  app.startup();
  await nextTurn();
  assert.equal(app.requests.length, 0);
  assert.equal(app.store.getState().authState.isAuthenticated, false);
  app.store.getState().setApiResponse({ isValid: true });
  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(app.store.getState().user?.address, 'GWALLET');
});

test('startup does not restore a saved wallet for an invalid appId', async () => {
  const first = setup({ method: 'wallet' });
  await first.authenticate();
  const app = setup({ storage: first.storage, method: 'wallet', ready: false });
  app.store.getState().setApiResponse({ isValid: false });
  app.startup();
  await nextTurn();
  app.store.getState().setIsReady(true);
  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(app.requests.length, 0);
  assert.equal(app.store.getState().authState.isAuthenticated, false);
});

test('wallet restore needs only the verified external address, without a custodial account', async () => {
  const first = setup({ method: 'wallet' });
  await first.authenticate();
  const app = setup({ storage: first.storage, method: 'wallet' });
  app.respond(async () => ({
    status: 200,
    result: {
      auth_method: 'wallet',
      auth_value: 'freighter',
      wallet: 'GWALLET',
    },
  }));
  assert.equal(
    await app.load('src/utils/checkRecentLogins').checkRecentLogins(),
    true,
  );
  assert.equal(app.store.getState().user.address, 'GWALLET');
  assert.equal(app.session.getJwt(), 'session-token');
});

test('wallet login survives a later browser session using only persisted storage', async () => {
  const first = setup({ method: 'wallet' });
  await first.authenticate();
  const disk = memoryStorage();
  disk.setItem(JWT_KEY, first.storage.getItem(JWT_KEY));
  const record = JSON.parse(first.storage.getItem(SESSION_KEY));
  record.timestamp = Date.now() - 8 * 60 * 60 * 1000;
  disk.setItem(SESSION_KEY, JSON.stringify(record));
  const reopened = setup({ storage: disk, method: 'wallet' });
  reopened.startup();
  await nextTurn();
  assert.equal(reopened.store.getState().user?.address, 'GWALLET');
  assert.equal(reopened.session.getJwt(), 'session-token');
  reopened.store.getState().logoutAction();
  const loggedOut = setup({ storage: disk, method: 'wallet' });
  loggedOut.startup();
  await nextTurn();
  assert.equal(loggedOut.store.getState().authState.isAuthenticated, false);
  assert.equal(loggedOut.requests.length, 0);
});

test('wallet restore never uses the custodial address when the API omits the external wallet', async () => {
  const first = setup({ method: 'wallet' });
  await first.authenticate();
  const app = setup({ storage: first.storage, method: 'wallet' });
  app.respond(async () => ({
    status: 200,
    result: {
      public_key: 'GCUSTODIAL',
      auth_method: 'wallet',
      auth_value: 'freighter',
    },
  }));
  assert.equal(
    await app.load('src/utils/checkRecentLogins').checkRecentLogins(),
    false,
  );
  assert.equal(app.store.getState().user, undefined);
  assert.equal(app.storage.getItem(JWT_KEY), 'session-token');
});

test('an expired wallet session cannot fall back to connecting the wallet', async () => {
  const first = setup({ method: 'wallet' });
  await first.authenticate();
  const app = setup({ storage: first.storage, method: 'wallet' });
  app.store.getState().setWallets([app.wallet]);
  app.respond(async () => ({ status: 401 }));
  app.startup();
  await nextTurn();
  assert.equal(app.store.getState().authState.isAuthenticated, false);
  assert.equal(app.storage.getItem(JWT_KEY), null);
  assert.equal(app.storage.getItem(SESSION_KEY), null);
  assert.equal(app.walletCalls.connect, 0);
});

test('wallet restoration uses the API identity even if local metadata or the active wallet changes', async () => {
  const first = setup({ method: 'wallet' });
  await first.authenticate();
  const record = JSON.parse(first.storage.getItem(SESSION_KEY));
  first.storage.setItem(
    SESSION_KEY,
    JSON.stringify({
      ...record,
      authValue: 'Rabet',
      address: 'GOTHER',
    }),
  );
  const app = setup({ storage: first.storage, method: 'wallet' });
  app.wallet.connect = async () => 'GOTHER';
  app.store.getState().setWallets([app.wallet]);
  assert.equal(
    await app.load('src/utils/checkRecentLogins').checkRecentLogins(),
    true,
  );
  assert.equal(app.store.getState().user.address, 'GWALLET');
  assert.equal(app.store.getState().user.authValue, 'Freighter');
});

test('legacy wallet reconnect records still work without a stored JWT', async () => {
  const app = setup({ method: 'wallet' });
  app.storage.setItem(
    SESSION_KEY,
    JSON.stringify({
      authMethod: 'wallet',
      authValue: 'wallet-user',
      timestamp: Date.now(),
    }),
  );
  app.store
    .getState()
    .setWallets([{ name: 'wallet-user', connect: async () => 'GUSER' }]);
  assert.equal(
    await app.load('src/utils/checkRecentLogins').checkRecentLogins(),
    true,
  );
  assert.equal(app.session.getJwt(), undefined);
  assert.equal(app.requests.length, 0);
});

test('legacy wallet restoration waits for wallet detection before reconnecting', async () => {
  const app = setup({ method: 'wallet', ready: false });
  app.storage.setItem(
    SESSION_KEY,
    JSON.stringify({
      authMethod: 'wallet',
      authValue: 'Freighter',
      timestamp: Date.now(),
    }),
  );
  const restore = app.load('src/utils/checkRecentLogins').checkRecentLogins();
  await nextTurn();
  assert.equal(app.walletCalls.connect, 0);
  app.store.getState().setWallets([app.wallet]);
  app.store.getState().setIsReady(true);
  assert.equal(await restore, true);
  assert.equal(app.store.getState().user.address, 'GWALLET');
  assert.equal(app.walletCalls.connect, 1);
  assert.equal(app.requests.length, 0);
});

test('logout cancels legacy restoration while wallet detection is pending', async () => {
  const app = setup({ method: 'wallet', ready: false });
  app.storage.setItem(
    SESSION_KEY,
    JSON.stringify({
      authMethod: 'wallet',
      authValue: 'Freighter',
      timestamp: Date.now(),
    }),
  );
  const restore = app.load('src/utils/checkRecentLogins').checkRecentLogins();
  await nextTurn();
  app.store.getState().logoutAction();
  app.store.getState().setWallets([app.wallet]);
  app.store.getState().setIsReady(true);
  assert.equal(await restore, false);
  assert.equal(app.walletCalls.connect, 0);
  assert.equal(app.store.getState().user, undefined);
  assert.equal(app.storage.getItem(SESSION_KEY), null);
});

test('Freighter branding preserves named login and the API wallet identity', async () => {
  const freighter = setup().load('src/wallets/freighter').freighterConfig;

  for (const name of [
    'freighter',
    ' VARIAL ',
    'Freighter (Varial)',
    'Varial (Freighter)',
    'Varial (formerly Freighter)',
    'freighter-varial',
  ]) {
    const app = setup({ method: 'wallet', walletName: freighter.name });
    app.store.getState().setWallets([app.wallet]);

    const user = await app.load('src/exports/loginMethods').loginWallet(name);
    assert.equal(user.authValue, 'Freighter (Varial)');
    const challenge = app.requests.find(({ url }) => url.endsWith('/auth'));
    assert.equal(JSON.parse(challenge.options.body).auth_value, 'Freighter');
    assert.equal(
      JSON.parse(app.storage.getItem(SESSION_KEY)).authValue,
      'Freighter (Varial)',
    );
  }
});

for (const withJwt of [false, true]) {
  test(`Freighter branding restores an existing ${withJwt ? 'JWT' : 'legacy'} session`, async () => {
    const freighter = setup().load('src/wallets/freighter').freighterConfig;
    for (const alias of [
      'Freighter',
      'varial',
      'Freighter (Varial)',
      'Varial (formerly Freighter)',
    ]) {
      const app = setup({ method: 'wallet', walletName: freighter.name });
      app.storage.setItem(
        SESSION_KEY,
        JSON.stringify({
          appId: 'app-one',
          authMethod: 'wallet',
          authValue: alias,
          timestamp: Date.now(),
          ...(withJwt ? { jwt: 'session-token' } : {}),
        }),
      );
      app.store.getState().setWallets([app.wallet]);
      app.respond(async () => ({
        status: 200,
        result: {
          auth_method: 'wallet',
          auth_value: alias.toLowerCase(),
          wallet: 'GWALLET',
        },
      }));

      assert.equal(
        await app.load('src/utils/checkRecentLogins').checkRecentLogins(),
        true,
      );
      assert.equal(app.store.getState().user.authValue, 'Freighter (Varial)');
      assert.equal(app.walletCalls.connect, withJwt ? 0 : 1);
      assert.equal(
        JSON.parse(app.storage.getItem(SESSION_KEY)).authValue,
        'Freighter (Varial)',
      );
    }
  });
}

test('wallet aliases do not bypass availability or wallet login configuration', async () => {
  const freighter = setup().load('src/wallets/freighter').freighterConfig;
  for (const alias of ['freighter', 'varial', 'Freighter (Varial)']) {
    const app = setup({ method: 'wallet', walletName: freighter.name });
    await assert.rejects(
      app.load('src/exports/loginMethods').loginWallet(alias),
      /not available in this browser/,
    );
    app.store.getState().setWallets([app.wallet]);
    app.store.setState((state) => ({
      ...state,
      config: { ...state.config, loginMethods: ['email'] },
    }));
    await assert.rejects(
      app.load('src/exports/loginMethods').loginWallet(alias),
      /'wallet' is not enabled/,
    );
    assert.equal(app.walletCalls.connect, 0);
  }
});
