const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(process.env.OVERRIDE_SOURCE || path.join(__dirname, '..', 'override.js'), 'utf8');
const mainGroup = '🌐 主代理';
const homeGroup = '🏠住宅出口-勿选';

function inputConfig() {
  return {
    'mixed-port': 7890,
    proxies: [{ name: 'US West', type: 'socks5', server: '192.0.2.10', port: 1080 }]
  };
}

function run(config = inputConfig(), options = {}, settings = {}) {
  const context = vm.createContext({ module: { exports: {} } });
  vm.runInContext(source, context);
  context.settingsJson = JSON.stringify(settings);
  vm.runInContext(`
    Object.keys(JSON.parse(settingsJson)).forEach(function(key) {
      USER_CONFIG[key] = JSON.parse(settingsJson)[key];
    });
  `, context);
  return context.module.exports(config, options);
}

function homeOptions(extra = {}) {
  return { homeport: { enable: true, proxy: { server: '192.0.2.20', port: 1080 }, ...extra } };
}

function assertLockdown(config) {
  assert.deepEqual(Array.from(config.rules), ['MATCH,REJECT']);
  assert.equal(config.mode, 'rule');
  assert.equal(config['allow-lan'], false);
  assert.equal(config.proxies.length, 0);
  assert.equal(config['proxy-providers'], undefined);
  assert.ok(config.listeners.every(listener => !listener.proxy && !listener.rule));
}

test('F1: existing listeners cannot bypass routing through proxy or rule', () => {
  const config = inputConfig();
  config.listeners = [{ name: 'old', type: 'mixed', port: 7896, proxy: 'DIRECT', rule: 'old-rules' }];
  const output = run(config);
  const listener = output.listeners.find(entry => entry.name === 'old');
  assert.ok(listener);
  assert.equal(listener.proxy, undefined);
  assert.equal(listener.rule, undefined);
  assert.equal(listener.listen, '127.0.0.1');
});

test('F2: all homeport processes reject UDP and route only TCP when UDP is unavailable', () => {
  const output = run(inputConfig(), homeOptions());
  for (const processName of ['com.anthropic.claude', 'com.android.vending', 'com.google.android.apps.walletnfcrel']) {
    const guard = `AND,((NETWORK,UDP),(PROCESS-NAME,${processName})),REJECT`;
    const route = `AND,((NETWORK,TCP),(PROCESS-NAME,${processName})),${homeGroup}`;
    assert.ok(output.rules.includes(guard), processName);
    assert.ok(output.rules.includes(route), processName);
    assert.ok(output.rules.indexOf(guard) < output.rules.indexOf(route));
  }
});

test('F2: UDP-capable homeport retains process UDP routing', () => {
  const output = run(inputConfig(), homeOptions({ proxy: { server: '192.0.2.20', port: 1080, udp: true } }));
  assert.ok(output.rules.includes(`PROCESS-NAME,com.android.vending,${homeGroup}`));
  assert.ok(!output.rules.includes('AND,((NETWORK,UDP),(PROCESS-NAME,com.android.vending)),REJECT'));
});

test('F3: global mode does not expose a public DoT DIRECT rule', () => {
  const output = run(inputConfig(), { GLOBAL_ALL: true });
  assert.ok(!output.rules.some(rule => rule.includes('DST-PORT,853') && rule.endsWith(',DIRECT')));
});

test('F3: global mode rejects explicit process DIRECT and direct residential relay', () => {
  assertLockdown(run(inputConfig(), { GLOBAL_ALL: true }, {
    processPolicies: [{ process: 'curl.exe', action: 'DIRECT' }]
  }));
  assertLockdown(run(inputConfig(), { ...homeOptions({ relay: 'DIRECT' }), GLOBAL_ALL: true }));
});

test('F3/F4: missing pinned node yields a pure reject configuration', () => {
  assertLockdown(run(inputConfig(), { PINNED_PROXY: 'not-present' }));
});

test('F4: invalid policy locks down without mutating input', () => {
  const config = inputConfig();
  const original = JSON.stringify(config);
  const output = run(config, {}, { processPolicies: [{ process: 'curl.exe', action: 'not-present' }] });
  assertLockdown(output);
  assert.equal(JSON.stringify(config), original);
});

test('F4: throw mode reports errors without mutating input', () => {
  const config = inputConfig();
  const original = JSON.stringify(config);
  assert.throws(() => run(config, { FAIL_CLOSED_MODE: 'throw' }, {
    processPolicies: [{ process: 'curl.exe', action: 'not-present' }]
  }), /action/);
  assert.equal(JSON.stringify(config), original);
});

test('F4: invalid boolean and listener conflict also lock down', () => {
  assertLockdown(run(inputConfig(), { ENABLE_TUN: 'true' }));
  assertLockdown(run({ ...inputConfig(), 'mixed-port': 7895 }));
});

test('F4: lockdown preserves an explicitly disabled TUN', () => {
  const output = run(inputConfig(), { ENABLE_TUN: false }, {
    processPolicies: [{ process: 'curl.exe', action: 'missing' }]
  });
  assertLockdown(output);
  assert.equal(output.tun.enable, false);
});

test('F4: lockdown discards inherited routes, providers, controllers and LAN exposure', () => {
  const config = {
    ...inputConfig(), mode: 'direct', 'allow-lan': true,
    'external-controller': '0.0.0.0:9090',
    listeners: [{ name: 'unsafe', type: 'mixed', port: 7896, proxy: 'DIRECT' }],
    'proxy-providers': { old: { type: 'http', url: 'https://example.com/proxies.yaml' } },
    rules: ['MATCH,DIRECT']
  };
  const output = run(config, { processPolicies: [{ process: 'curl.exe', action: 'missing' }] });
  assertLockdown(output);
  assert.equal(output['external-controller'], undefined);
  assert.ok(!output.listeners.some(listener => listener.name === 'unsafe'));
  assert.ok(output.dns.nameserver.every(server => server.endsWith('#REJECT')));
});

test('F4: successful generation also leaves its input unchanged', () => {
  const config = inputConfig();
  const original = JSON.stringify(config);
  const output = run(config);
  assert.notEqual(output, config);
  assert.equal(JSON.stringify(config), original);
});

for (const ports of [[70000], [0], ['9000-8000'], ['1-65536']]) {
  test(`F5: rejects invalid ports ${JSON.stringify(ports)}`, () => {
    assert.throws(() => run(inputConfig(), { FAIL_CLOSED_MODE: 'throw' }, {
      processPolicies: [{ process: 'curl.exe', ports, action: 'MAIN' }]
    }), /ports/);
  });
}

for (const cidrs of [['999.1.1.1/24'], ['192.0.2.1/33'], ['2001:db8::/129'], ['1::2::3/64'], ['abcd/64']]) {
  test(`F5: rejects invalid CIDRs ${JSON.stringify(cidrs)}`, () => {
    assert.throws(() => run(inputConfig(), { FAIL_CLOSED_MODE: 'throw' }, {
      processPolicies: [{ process: 'curl.exe', cidrs, action: 'MAIN' }]
    }), /cidrs/);
  });
}

test('F5: accepts IPv4/IPv6 boundary prefixes and valid port ranges', () => {
  const output = run(inputConfig(), { FAIL_CLOSED_MODE: 'throw' }, {
    processPolicies: [{ process: 'curl.exe', cidrs: ['0.0.0.0/0', '192.0.2.1/32', '::/0', '::1/128', '::ffff:192.0.2.1/128'], ports: [1, 65535, '8000-8999'], action: 'MAIN' }]
  });
  assert.ok(output.rules.some(rule => rule.includes('PROCESS-NAME,curl.exe')));
});

test('F6: homeport targets precede STUN TCP fallback', () => {
  const output = run(inputConfig(), homeOptions());
  const domainIndex = output.rules.indexOf(`DOMAIN-SUFFIX,claude.ai,${homeGroup}`);
  const stunIndex = output.rules.indexOf(`AND,((NETWORK,TCP),(DST-PORT,3478)),${mainGroup}`);
  assert.ok(domainIndex >= 0 && stunIndex > domainIndex);
});

test('F7: single-exit Docker group uses the main group even with US-only nodes', () => {
  const output = run();
  const dockerGroup = output['proxy-groups'].find(group => group.name === 'Docker-JP-SG-CA-KR');
  assert.deepEqual(Array.from(dockerGroup.proxies), [mainGroup]);
  assert.equal(dockerGroup.use, undefined);
});

test('F7: homeport mode preserves the regional Docker group', () => {
  const config = inputConfig();
  config.proxies.push({ name: 'Japan', type: 'socks5', server: '192.0.2.11', port: 1080 });
  const output = run(config, homeOptions());
  const dockerGroup = output['proxy-groups'].find(group => group.name === 'Docker-JP-SG-CA-KR');
  assert.deepEqual(Array.from(dockerGroup.proxies), ['Japan', 'REJECT']);
});

test('F3: global mode cannot enable domestic STUN or Docker Hub direct exceptions', () => {
  const output = run(inputConfig(), { GLOBAL_ALL: true, DOCKER_HUB_VIA_PROXY: false });
  const directRules = output.rules.filter(rule => /,DIRECT(?:,|$)/.test(rule));
  assert.ok(!directRules.some(rule => /stun|docker\.io|DST-PORT,853/.test(rule)));
});

test('processPolicies options are applied as an array', () => {
  const output = run(inputConfig(), { processPolicies: [{ process: 'curl.exe', action: 'MAIN' }] });
  assert.ok(output.rules.includes(`PROCESS-NAME,curl.exe,${mainGroup}`));
});

test('R1: inherited top-level tunnels are removed without changing the input', () => {
  const config = inputConfig();
  config.tunnels = [{ network: ['tcp'], address: '127.0.0.1:19080', target: '192.0.2.50:443', proxy: 'DIRECT' }];
  const original = JSON.stringify(config);
  const output = run(config, { GLOBAL_ALL: true });
  assert.equal(output.tunnels, undefined);
  assert.equal(JSON.stringify(config), original);
});

test('R2: inline providers sanitize blocked types, reserved names and node bindings', () => {
  const payload = ['direct', 'Direct', 'REJECT', 'dns', 'compatible'].map((type, index) => ({ name: `US Bad ${index}`, type }));
  payload.push({ name: 'Docker-JP-SG-CA-KR', type: 'socks5', server: '192.0.2.30', port: 1080 });
  payload.push({ name: ' US Good ', type: 'socks5', server: '192.0.2.30', port: 1080, 'dialer-proxy': 'DIRECT', 'interface-name': 'old', 'routing-mark': 10 });
  const config = { ...inputConfig(), 'proxy-providers': { sample: { type: 'inline', payload } } };
  const original = JSON.stringify(config);
  const output = run(config, { GLOBAL_ALL: true });
  const provider = output['proxy-providers'].sample;
  assert.equal(provider.payload.length, 1);
  assert.equal(provider.payload[0].name, 'US Good');
  assert.equal(provider.payload[0]['dialer-proxy'], undefined);
  assert.equal(provider.payload[0]['interface-name'], undefined);
  assert.equal(provider.payload[0]['routing-mark'], undefined);
  assert.equal(JSON.stringify(config), original);
});

for (const type of ['http', 'file', 'inline']) {
  test(`R2/R3: ${type} providers retain user exclusions and enforce runtime type/name exclusions`, () => {
    const config = inputConfig();
    config['proxy-providers'] = { sample: {
      type, url: 'https://example.com/proxies.yaml', path: 'provider-test.yaml',
      payload: [{ name: 'US Good', type: 'socks5', server: '192.0.2.30', port: 1080 }],
      'exclude-type': ' ss | HTTP ', 'exclude-filter': '(?i)maintenance'
    } };
    const provider = run(config)['proxy-providers'].sample;
    const excluded = provider['exclude-type'].split('|');
    for (const blocked of ['ss', 'http', 'direct', 'reject', 'dns', 'compatible']) assert.ok(excluded.includes(blocked), blocked);
    assert.ok(provider['exclude-filter'].startsWith('(?i)maintenance`'));
    assert.ok(provider['exclude-filter'].includes('Docker-JP-SG-CA-KR'));
    assert.ok(provider['exclude-filter'].includes(mainGroup));
  });
}

test('R2: providers containing only unsafe inline nodes lock down', () => {
  assertLockdown(run({ ...inputConfig(), 'proxy-providers': { sample: {
    type: 'inline', payload: [{ name: 'US Bad', type: 'direct' }]
  } } }));
});

test('R2: inline proxies alias is normalized into a sanitized payload', () => {
  const output = run({ ...inputConfig(), 'proxy-providers': { sample: {
    type: 'inline', proxies: [{ name: 'US Good', type: 'socks5', server: '192.0.2.30', port: 1080 }]
  } } });
  assert.equal(output['proxy-providers'].sample.proxies, undefined);
  assert.equal(output['proxy-providers'].sample.payload[0].name, 'US Good');
});

test('R3: subscription nodes cannot collide with the generated Docker group', () => {
  const config = inputConfig();
  config.proxies.push({ name: 'Docker-JP-SG-CA-KR', type: 'socks5', server: '192.0.2.30', port: 1080 });
  const output = run(config);
  assert.ok(!output.proxies.some(proxy => proxy.name === 'Docker-JP-SG-CA-KR'));
  const names = output.proxies.concat(output['proxy-groups']).map(entry => entry.name);
  assert.equal(new Set(names).size, names.length);
});

for (const name of ['DIRECT', 'REJECT', 'GLOBAL', 'Docker-JP-SG-CA-KR']) {
  for (const field of ['main', 'homeportExit']) {
    test(`R3: groups.${field} cannot use reserved name ${name}`, () => {
      assertLockdown(run(inputConfig(), { groups: { [field]: name } }));
    });
  }
}

test('R4: inherited switches cannot change failure mode or disable fallback TUN', () => {
  const options = Object.create({ switches: { failClosedMode: 'throw', enableTun: false } });
  options.processPolicies = [{ process: 'curl.exe', action: 'missing' }];
  const output = run(inputConfig(), options);
  assertLockdown(output);
  assert.equal(output.tun.enable, true);
});

test('R4: inherited nested switch properties are ignored and own values are honored', () => {
  const switches = Object.create({ failClosedMode: 'throw' });
  switches.enableTun = false;
  const output = run(inputConfig(), { switches, processPolicies: [{ process: 'curl.exe', action: 'missing' }] });
  assertLockdown(output);
  assert.equal(output.tun.enable, false);
});

test('R4: inherited Docker settings cannot change the lockdown listener port', () => {
  const options = Object.create({ docker: { port: 19081 }, DOCKER_PORT: 19082 });
  options.processPolicies = [{ process: 'curl.exe', action: 'missing' }];
  const output = run(inputConfig(), options);
  assertLockdown(output);
  assert.equal(output.listeners[0].port, 7895);
});

test('R4: own nested Docker port wins over the legacy port on failure', () => {
  const output = run(inputConfig(), { DOCKER_PORT: 19082, docker: { port: 19081 }, processPolicies: [{ process: 'curl.exe', action: 'missing' }] });
  assertLockdown(output);
  assert.equal(output.listeners[0].port, 19081);
});

test('accounts: five loopback ports use guarded IN-PORT rules and forward-only inheritance', () => {
  const output = run();
  for (let index = 1; index <= 5; index++) {
    const listener = output.listeners.find(entry => entry.name === `acc${index}`);
    assert.ok(listener);
    assert.equal(listener.port, 17890 + index);
    assert.equal(listener.listen, '127.0.0.1');
    assert.equal(listener.proxy, undefined);
    const group = output['proxy-groups'].find(entry => entry.name === `👤 账号${index}`);
    assert.equal(group.proxies[0], index < 5 ? `👤 账号${index + 1}` : mainGroup);
    assert.ok(!group.proxies.some(name => /^👤 账号/.test(name) && Number(name.replace('👤 账号', '')) <= index));
    const routeIndex = output.rules.indexOf(`IN-PORT,${17890 + index},👤 账号${index}`);
    assert.ok(routeIndex > output.rules.indexOf('IP-CIDR6,::/0,REJECT,no-resolve'));
    assert.ok(routeIndex < output.rules.findIndex(rule => rule.startsWith('IN-PORT,7895,')));
  }
});

test('accounts: pure provider groups keep inheritance targets and use together', () => {
  const output = run({ 'proxy-providers': { sample: { type: 'inline', payload: [{ name: 'US Provider', type: 'socks5', server: '192.0.2.30', port: 1080 }] } } });
  const group = output['proxy-groups'].find(entry => entry.name === '👤 账号1');
  assert.ok(group);
  assert.equal(group.proxies[0], '👤 账号2');
  assert.deepEqual(Array.from(group.use), ['sample']);
});

test('accounts: disabling inheritance leaves independent node selections', () => {
  const output = run(inputConfig(), { multiAccount: { inheritNext: false } });
  const group = output['proxy-groups'].find(entry => entry.name === '👤 账号1');
  assert.ok(group);
  assert.deepEqual(Array.from(group.proxies), ['US West', 'REJECT']);
});

test('accounts: disabled feature generates no account groups, ports or rules', () => {
  const output = run(inputConfig(), { multiAccount: { enable: false } });
  assert.ok(!output.listeners.some(entry => /^acc\d+$/.test(entry.name)));
  assert.ok(!output['proxy-groups'].some(entry => entry.name.startsWith('👤 账号')));
});

test('accounts: rule bypass is rejected instead of weakening security gates', () => {
  assertLockdown(run(inputConfig(), { multiAccount: { bypassRules: true } }));
});

for (const patch of [{ count: 65 }, { count: 0 }, { startPort: 65534 }, { startPort: 7890 }, { startPort: 7895 }, { type: 'socks' }, { groupNamePrefix: 'bad,' }, { groupNamePrefix: 'bad`' }, { listenerNamePrefix: 'docker-in', count: 1 }]) {
  test(`accounts: invalid configuration is rejected ${JSON.stringify(patch)}`, () => {
    const config = inputConfig();
    if (patch.listenerNamePrefix) config.listeners = [{ name: 'docker-in1', type: 'mixed', port: 19090 }];
    assertLockdown(run(config, { multiAccount: patch }));
  });
}

test('accounts: existing listeners are never silently replaced by matching account names', () => {
  const config = { ...inputConfig(), listeners: [{ name: 'acc1', type: 'mixed', port: 19090 }] };
  assertLockdown(run(config));
});

test('accounts: account names are reserved for static nodes and providers', () => {
  const config = inputConfig();
  config.proxies.push({ name: '👤 账号1', type: 'socks5', server: '192.0.2.30', port: 1080 });
  config['proxy-providers'] = { sample: { type: 'inline', payload: config.proxies } };
  const output = run(config);
  assert.ok(!output.proxies.some(entry => entry.name === '👤 账号1'));
  assert.ok(!output['proxy-providers'].sample.payload.some(entry => entry.name === '👤 账号1'));
});

test('accounts: process policies can target an account group', () => {
  const output = run(inputConfig(), { processPolicies: [{ process: 'curl.exe', action: '👤 账号2' }] });
  assert.ok(output.rules.includes('PROCESS-NAME,curl.exe,👤 账号2'));
});

test('accounts: HTTP listeners use custom ports and naming without UDP', () => {
  const output = run(inputConfig(), { multiAccount: { count: 2, startPort: 19091, type: 'http', listenerNamePrefix: 'profile', groupNamePrefix: 'Profile ', groupNameSuffix: ' Exit' } });
  const listener = output.listeners.find(entry => entry.name === 'profile1');
  assert.ok(listener);
  assert.equal(listener.port, 19091);
  assert.equal(listener.type, 'http');
  assert.equal(listener.udp, undefined);
  assert.ok(output.rules.includes('IN-PORT,19091,Profile 1 Exit'));
});

test('accounts: lockdown retains safe account ports as guarded reject-only listeners', () => {
  const output = run(inputConfig(), { processPolicies: [{ process: 'curl.exe', action: 'missing' }] });
  assertLockdown(output);
  for (let index = 1; index <= 5; index++) {
    assert.ok(output.listeners.some(entry => entry.port === 17890 + index && entry.listen === '127.0.0.1' && !entry.proxy));
  }
});
