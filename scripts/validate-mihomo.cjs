const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const main = require('../override.js');

const executable = process.argv[2];
if (!executable || !fs.existsSync(executable)) {
  throw new Error('Usage: node scripts/validate-mihomo.cjs <path-to-mihomo-executable> [data-directory]');
}

const directory = process.argv[3] ? path.resolve(process.argv[3]) : path.join(__dirname, '..', '.validation', 'runtime');
fs.mkdirSync(directory, { recursive: true });
const base = () => ({
  'mixed-port': 7890,
  proxies: [
    { name: 'US West', type: 'socks5', server: '192.0.2.10', port: 1080 },
    { name: 'Japan', type: 'socks5', server: '192.0.2.11', port: 1080 }
  ]
});
const homeport = { enable: true, proxy: { server: '192.0.2.20', port: 1080 } };
const safeProvider = () => ({ type: 'inline', payload: [{ name: 'US Provider', type: 'socks5', server: '192.0.2.30', port: 1080 }] });
const unsafeProviderNodes = () => ['direct', 'DIRECT', 'reject', 'dns', 'compatible'].map((type, index) => ({ name: `US Unsafe ${index}`, type }));
const inheritedOptions = () => Object.assign(Object.create({ switches: { failClosedMode: 'throw', enableTun: false }, docker: { port: 19081 } }), {
  processPolicies: [{ process: 'curl.exe', action: 'missing' }]
});
const scenarios = [
  { name: 'default' },
  { name: 'global', options: { GLOBAL_ALL: true } },
  { name: 'homeport', options: { homeport } },
  { name: 'global-homeport', options: { GLOBAL_ALL: true, homeport } },
  { name: 'homeport-udp', options: { homeport: { enable: true, proxy: { server: '192.0.2.20', port: 1080, udp: true } } } },
  { name: 'lockdown-policy', options: { processPolicies: [{ process: 'curl.exe', action: 'missing' }] }, blocked: true },
  { name: 'lockdown-pin', options: { PINNED_PROXY: 'missing' }, blocked: true },
  { name: 'lockdown-conflict', input: () => ({ ...base(), 'mixed-port': 7895 }), blocked: true },
  { name: 'inherited-listener', input: () => ({ ...base(), listeners: [{ name: 'old', type: 'mixed', port: 7896, proxy: 'DIRECT', rule: 'missing-rules' }] }) },
  { name: 'process-policy', options: { processPolicies: [{ processRegex: '(?i)^curl.*', cidrs: ['192.0.2.0/24', '2001:db8::/32'], ports: ['8000-8999', 443], action: 'MAIN' }] } },
  { name: 'single-exit-provider', input: () => ({ ...base(), 'proxy-providers': { sample: { type: 'inline', payload: [{ name: 'Japan Provider', type: 'socks5', server: '192.0.2.30', port: 1080 }] } } }) },
  { name: 'inherited-tunnel', options: { GLOBAL_ALL: true }, input: () => ({ ...base(), tunnels: [{ network: ['tcp'], address: '127.0.0.1:19080', target: '192.0.2.50:443', proxy: 'DIRECT' }] }) },
  { name: 'provider-mixed-types', options: { GLOBAL_ALL: true }, input: () => ({ ...base(), 'proxy-providers': { sample: { type: 'inline', payload: safeProvider().payload.concat(unsafeProviderNodes()) } } }) },
  { name: 'provider-update-exclusions', options: { GLOBAL_ALL: true }, input: () => ({ ...base(), 'proxy-providers': { sample: safeProvider() } }), simulateRefresh: true },
  { name: 'provider-only-unsafe', input: () => ({ ...base(), 'proxy-providers': { sample: { type: 'inline', payload: unsafeProviderNodes() } } }), blocked: true },
  { name: 'node-group-collision', input: () => ({ ...base(), proxies: base().proxies.concat([{ name: 'Docker-JP-SG-CA-KR', type: 'socks5', server: '192.0.2.30', port: 1080 }]) }) },
  { name: 'reserved-group-lockdown', options: { groups: { main: 'DIRECT' } }, blocked: true },
  { name: 'inherited-switches-lockdown', options: inheritedOptions(), blocked: true },
  { name: 'inherited-docker-lockdown', options: Object.assign(Object.create({ docker: { port: 19081 } }), { processPolicies: [{ process: 'curl.exe', action: 'missing' }] }), blocked: true },
  { name: 'accounts-disabled', options: { multiAccount: { enable: false } } },
  { name: 'accounts-no-inheritance', options: { multiAccount: { inheritNext: false } } },
  { name: 'accounts-provider-only', input: () => ({ 'mixed-port': 7890, 'proxy-providers': { sample: safeProvider() } }) },
  { name: 'accounts-http', options: { multiAccount: { type: 'http', count: 2, startPort: 19091, groupNamePrefix: 'Profile ' } } },
  { name: 'accounts-policy', options: { processPolicies: [{ process: 'curl.exe', action: '👤 账号2' }] } },
  { name: 'accounts-bypass-lockdown', options: { multiAccount: { bypassRules: true } }, blocked: true },
  { name: 'accounts-port-lockdown', options: { multiAccount: { startPort: 7895 } }, blocked: true },
  { name: 'accounts-name-lockdown', input: () => ({ ...base(), listeners: [{ name: 'acc1', type: 'mixed', port: 19090 }] }), blocked: true },
  { name: 'accounts-maximum', options: { multiAccount: { count: 64 } } },
  { name: 'docker-custom-name', options: { groups: { docker: 'Docker Custom' } } }
];

for (const scenario of scenarios) {
  const config = main((scenario.input || base)(), scenario.options || {});
  if (scenario.blocked) {
    assert.deepEqual(config.rules, ['MATCH,REJECT'], scenario.name);
  } else {
    assert.ok(config.rules.length > 1, `${scenario.name} unexpectedly locked down`);
  }
  if (scenario.name === 'inherited-tunnel') assert.equal(config.tunnels, undefined);
  if (scenario.name === 'inherited-switches-lockdown') assert.equal(config.tun.enable, true);
  if (scenario.name === 'inherited-docker-lockdown') assert.equal(config.listeners[0].port, 7895);
  if (scenario.simulateRefresh) {
    config['proxy-providers'].sample.payload.push(...unsafeProviderNodes());
    config['proxy-providers'].sample.payload.push({ name: 'Docker-JP-SG-CA-KR', type: 'unsupported-reserved-fixture' });
  }
  const filename = path.join(directory, `${scenario.name}.json`);
  fs.writeFileSync(filename, JSON.stringify(config, null, 2));
  const result = spawnSync(path.resolve(executable), ['-t', '-d', directory, '-f', filename], {
    encoding: 'utf8', timeout: 60000, windowsHide: true
  });
  fs.writeFileSync(path.join(directory, `${scenario.name}.log`), (result.stdout || '') + (result.stderr || ''));
  if (result.status !== 0 || result.error) {
    console.error(result.stdout, result.stderr);
    throw result.error || new Error(`${scenario.name}: Mihomo exited with ${result.status}`);
  }
  console.log(`PASS ${scenario.name}`);
}
console.log(`${scenarios.length} Mihomo configuration checks passed`);
