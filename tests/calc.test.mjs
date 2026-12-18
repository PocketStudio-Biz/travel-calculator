import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

const calcCode = fs.readFileSync('calc.js', 'utf8');
const zipsData = JSON.parse(fs.readFileSync('zips.json', 'utf8'));

function createTFContext() {
  const context = {
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    crypto: {
      getRandomValues: (arr) => crypto.randomFillSync(arr)
    },
    URL: URL,
    navigator: { userAgent: 'Node', platform: 'Linux', maxTouchPoints: 0 },
    fetch: () => { throw new Error('fetch not implemented'); },
    unescape: (s) => s.replace(/%([0-9A-F]{2})/g, (_, p1) => String.fromCharCode(parseInt(p1, 16))),
    escape: (s) => s.replace(/[^a-zA-Z0-9@*_+\-./]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')),
    Uint8Array: Uint8Array,
    Math: Math,
    JSON: JSON,
    Error: Error,
    isFinite: isFinite,
    String: String,
    Array: Array,
    Date: Date,
    encodeURIComponent: encodeURIComponent,
    decodeURIComponent: decodeURIComponent,
  };
  vm.createContext(context);
  const TF = vm.runInContext(calcCode + '; TF', context);
  TF.zips = zipsData;
  context.TF = TF;
  return context;
}

const context = createTFContext();
const TF = context.TF;

describe('TF.hav', () => {
  test('zero distance for same point', () => {
    const p = [34.0901, -118.4065]; // 90210 approx
    assert.equal(TF.hav(p, p), 0);
  });

  test('symmetry', () => {
    const a = [34.0901, -118.4065];
    const b = [47.6062, -122.3321];
    assert.equal(TF.hav(a, b), TF.hav(b, a));
  });

  test('known US distance (90210 to 98101)', () => {
    const a = zipsData['90210'];
    const b = zipsData['98101'];
    const d = TF.hav(a, b);
    assert.ok(d > 900 && d < 1050, `Distance ${d} should be between 900 and 1050 miles`);
  });
});

describe('TF.enc / TF.dec', () => {
  test('round-trip for mile mode', () => {
    const config = { mode: 'mile', base: '90210', flat: 10, rate: 2 };
    const enc = TF.enc(config);
    const dec = TF.dec(enc);
    assert.equal(dec.mode, 'mile');
    assert.equal(dec.base, '90210');
    assert.equal(dec.flat, 10);
    assert.equal(dec.rate, 2);
  });

  test('round-trip for zones mode', () => {
    const config = { mode: 'zones', base: '90210', zones: [{ to: 10, fee: 20 }] };
    const enc = TF.enc(config);
    const dec = TF.dec(enc);
    assert.equal(dec.mode, 'zones');
    assert.equal(dec.zones.length, 1);
    assert.equal(dec.zones[0].to, 10);
    assert.equal(dec.zones[0].fee, 20);
  });

  test('base64url alphabet (no +, /, =)', () => {
    // Force some chars that usually result in +, /
    const config = { name: '>>> ???' }; 
    const enc = TF.enc(config);
    assert.ok(!/[+/=]/.test(enc), `Encoded string ${enc} should not contain +, / or =`);
  });

  test('unicode business names', () => {
    const name = '🚀 Stars & Stripes 🇺🇸';
    const config = { name };
    const enc = TF.enc(config);
    const dec = TF.dec(enc);
    assert.equal(dec.name, name);
  });
});

describe('TF.clean', () => {
  test('throws on non-object', () => {
    assert.throws(() => TF.clean(null), /bad config/);
    assert.throws(() => TF.clean('string'), /bad config/);
  });

  test('contact URL filtering', () => {
    assert.equal(TF.clean({ contact: 'https://example.com' }).contact, 'https://example.com');
    assert.equal(TF.clean({ contact: 'http://example.com' }).contact, 'http://example.com');
    assert.equal(TF.clean({ contact: 'javascript:alert(1)' }).contact, '');
    assert.equal(TF.clean({ contact: 'data:text/html,hack' }).contact, '');
  });

  test('sms formatting', () => {
    assert.equal(TF.clean({ sms: '+1 (555) 123-4567' }).sms, '+15551234567');
  });

  test('email and to validation', () => {
    assert.equal(TF.clean({ email: 'test@example.com' }).email, 'test@example.com');
    assert.equal(TF.clean({ email: 'invalid' }).email, '');
    assert.equal(TF.clean({ to: 'recipient@example.com' }).to, 'recipient@example.com');
    assert.equal(TF.clean({ to: '0123456789abcdef0123456789abcdef' }).to, '0123456789abcdef0123456789abcdef'); // Hex ID
  });

  test('clamps road to [1, 2]', () => {
    assert.equal(TF.clean({ road: 0.5 }).road, 1);
    assert.equal(TF.clean({ road: 2.5 }).road, 2);
    assert.equal(TF.clean({ road: 1.5 }).road, 1.5);
  });

  test('coerces negative/NaN numbers to 0', () => {
    assert.equal(TF.clean({ min: -10 }).min, 0);
    assert.equal(TF.clean({ min: NaN }).min, 0);
    assert.equal(TF.clean({ free: 'abc' }).free, 0);
  });

  test('truncates name to 80 chars', () => {
    const longName = 'a'.repeat(100);
    assert.equal(TF.clean({ name: longName }).name.length, 80);
  });

  test('throws "no zones" when mode==="zones" and zones is empty', () => {
    assert.throws(() => TF.clean({ mode: 'zones', zones: [] }), /no zones/);
  });
});

describe('TF.quote', () => {
  test('mile mode calculations', () => {
    const config = TF.clean({
      base: '90210',
      mode: 'mile',
      flat: 10,
      free: 5,
      rate: 2,
      min: 15
    });
    
    // 90210 to 90210 is 0 miles.
    // fee = 10 + max(0, 0-5)*2 = 10. min is 15. so fee=15.
    const q1 = TF.quote(config, '90210');
    assert.equal(q1.fee, 15);
    
    // Waive
    config.waive = true;
    const q2 = TF.quote(config, '90210');
    assert.equal(q2.fee, 0);
    
    // Max out of range
    config.waive = false;
    config.max = 1;
    const q3 = TF.quote(config, '98101');
    assert.equal(q3.outOfRange, true);
    assert.equal(q3.fee, null);
  });

  test('rounding dollar vs cents', () => {
    const config = TF.clean({
      base: '90210',
      mode: 'mile',
      flat: 10.55,
      round: 'dollar'
    });
    // 0 miles -> fee = 10.55 -> round to 11
    assert.equal(TF.quote(config, '90210').fee, 11);
    
    config.round = 'cents';
    // 0 miles -> fee = 10.55
    assert.equal(TF.quote(config, '90210').fee, 10.55);
  });

  test('invalid zip errors', () => {
    const config = TF.clean({ base: '90210' });
    assert.equal(TF.quote(config, '00000').error, 'zip');
    
    const badConfig = { base: '00000' }; // bypass clean validation if possible or just use bad data
    assert.equal(TF.quote(badConfig, '90210').error, 'base');
  });

  test('zones mode calculations', () => {
    const config = TF.clean({
      base: '90210',
      mode: 'zones',
      zones: [
        { to: 20, fee: 30 },
        { to: 10, fee: 15 } // unsorted
      ]
    });
    
    // distance 0 is in the 10 mi zone
    const q1 = TF.quote(config, '90210');
    assert.equal(q1.fee, 15);
    assert.equal(q1.zoneLabel, '0–10 mi zone');
    
    // Find a zip approx 15 miles away? Let's just mock miles if needed, 
    // but the test says use real calc.js and zips.json.
    // 90210 is Beverly Hills. 90802 is Long Beach, approx 20-25 miles.
    // 90401 is Santa Monica, approx 5 miles.
    
    const q2 = TF.quote(config, '90001'); // approx 12-15 miles from 90210
    assert.equal(q2.fee, 30);
    assert.equal(q2.zoneLabel, '10–20 mi zone');

    // out of range
    const q3 = TF.quote(config, '98101');
    assert.equal(q3.outOfRange, true);
  });
});

describe('Utility functions', () => {
  test('TF.money', () => {
    assert.equal(TF.money(10.555, 'dollar'), '$11');
    assert.equal(TF.money(10.555, 'cents'), '$10.56');
  });

  test('TF.msg', () => {
    const c = { name: 'Biz' };
    const d = { name: 'Client', zip: '90210', miles: 10, fee: 20 };
    const msg = TF.msg(c, d);
    assert.ok(msg.includes('Hi Biz!'));
    assert.ok(msg.includes('ZIP: 90210'));
    assert.ok(msg.includes('Est. travel fee: $20'));
  });

  test('TF.smsUrl', () => {
    assert.equal(TF.smsUrl('123', 'hi', true), 'sms:123&body=hi');
    assert.equal(TF.smsUrl('123', 'hi', false), 'sms:123?body=hi');
  });

  test('TF.mailUrl', () => {
    assert.equal(TF.mailUrl('a@b.com', 's', 'b'), 'mailto:a@b.com?subject=s&body=b');
  });

  test('TF.isIOS', () => {
    context.navigator.userAgent = 'iPhone';
    assert.ok(TF.isIOS());
    context.navigator.userAgent = 'Node';
    assert.ok(!TF.isIOS());
    context.navigator.userAgent = 'MacIntel';
    context.navigator.platform = 'MacIntel';
    context.navigator.maxTouchPoints = 2;
    assert.ok(TF.isIOS());
    context.navigator.maxTouchPoints = 0;
    assert.ok(!TF.isIOS());
  });

  test('TF.qid', () => {
    const qid = TF.qid();
    assert.match(qid, /^TFQ-\d{8}-[0-9A-F]{8}$/);
  });

  test('TF.rules / TF.record / TF.plain', () => {
    const c = TF.clean({ base: '90210', mode: 'mile', flat: 10 });
    const d = { id: 'ID', email: 'e', zip: 'z', miles: 5.5, fee: 10, verify: 'v', at: 't' };
    const rules = TF.rules(c);
    assert.equal(rules.mode, 'per_mile');
    
    const record = TF.record(c, d);
    assert.equal(record.quote_id, 'ID');
    assert.equal(record.miles, 5.5);
    
    const plain = TF.plain(record);
    assert.ok(plain.includes('Quote ID: ID'));
  });
});
