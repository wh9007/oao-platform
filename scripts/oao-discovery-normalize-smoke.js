/**
 * Local smoke tests for Discovery normalize (no network, no secrets).
 * Run: node scripts/oao-discovery-normalize-smoke.js
 */

import {
  canonicalizeWebsite,
  normalizeEnsName,
  assertSafeHttpUrl,
  computeChangeSet,
  parseNavCsv,
} from '../cloudflare/discovery/normalize.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assert failed');
}

assert(normalizeEnsName('Vitalik.ETH') === 'vitalik.eth', 'ens normalize');
assert(normalizeEnsName('https://foo.eth/') === 'foo.eth', 'ens from url-ish');

const a = canonicalizeWebsite('https://www.Example.com/?utm_source=x#frag');
assert(a.primaryKey === 'example.com', 'canonical domain');
assert(a.canonicalUrl === 'https://example.com/', 'canonical url');

const b = canonicalizeWebsite('https://example.com/app');
assert(b.primaryKey === 'example.com', 'path ignored for domain entity v1');

const c = canonicalizeWebsite('oao.eth');
assert(c.entityType === 'ENS' && c.primaryKey === 'oao.eth', 'ens entity');

assert(assertSafeHttpUrl('http://127.0.0.1/').ok === false, 'ssrf localhost');
assert(assertSafeHttpUrl('http://192.168.1.1/').ok === false, 'ssrf private');
assert(assertSafeHttpUrl('https://example.com').ok === true, 'public ok');

const changes = computeChangeSet(
  { name: 'Old', url: 'https://a.com', description: 'd1', category: 'AI' },
  { title: 'New', url: 'https://a.com', description: 'd1', category: 'AI' }
);
assert(changes.length === 1 && changes[0].field === 'name', 'changeset title');

const csv = `ID,网站类型,网站名称,网址,网站说明,联系邮箱
1,Web3,OAO,oao.eth,desc,a@b.c
2,AI,Example,https://www.example.com/?utm=1,hello,x@y.z
`;
const rows = parseNavCsv(csv);
assert(rows.length === 2, 'csv rows');
assert(rows[0].primaryKey === 'oao.eth', 'csv ens key');
assert(rows[1].primaryKey === 'example.com', 'csv web key');

console.log('oao-discovery-normalize-smoke: OK');
