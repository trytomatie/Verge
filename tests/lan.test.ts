import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanAddress, lanUrl } from '../server/lan.ts';

const nic = (address: string, internal = false, family = 'IPv4') => ({ address, internal, family, netmask: '', mac: '', cidr: null }) as never;

test('lan: the home-network address, not loopback, link-local or a virtual switch when a home one exists', () => {
  const ifaces = {
    lo: [nic('127.0.0.1', true)],
    'vEthernet (WSL)': [nic('172.20.0.1')],
    apipa: [nic('169.254.3.4')],
    v6: [nic('fe80::1', false, 'IPv6')],
    'Wi-Fi': [nic('192.168.1.23')],
  };
  assert.equal(lanAddress(ifaces), '192.168.1.23');
  assert.equal(lanAddress({ a: [nic('172.20.0.1')], b: [nic('10.0.0.5')] }), '10.0.0.5');
  assert.equal(lanAddress({ a: [nic('172.20.0.1')] }), '172.20.0.1', 'better than nothing');
  assert.equal(lanAddress({ lo: [nic('127.0.0.1', true)], apipa: [nic('169.254.3.4')] }), '', 'no network');
});

test('lan: the player link; none while the table listens on this PC only', () => {
  const ifaces = { 'Wi-Fi': [nic('192.168.1.23')] };
  assert.equal(lanUrl(8090, false, ifaces), 'http://192.168.1.23:8090');
  assert.equal(lanUrl(8090, true, ifaces), '', 'preparing (or the internet link set at start): 127.0.0.1 only');
  assert.equal(lanUrl(8090, false, {}), '');
});
