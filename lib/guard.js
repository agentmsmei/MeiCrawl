// SSRF guards: only public http/https targets, no credentials, no private/reserved IPs.
const dns = require('node:dns').promises;
const net = require('node:net');

function isForbiddenIPv4(address) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
  const [a, b] = parts;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isForbiddenIPv6(address) {
  const normalized = address.toLowerCase().split('%')[0];
  if (normalized === '::' || normalized === '::1') return true;
  const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isForbiddenIPv4(mapped[1]);
  const first = parseInt(normalized.split(':')[0] || '0', 16);
  return (
    (first & 0xfe00) === 0xfc00 ||
    (first & 0xffc0) === 0xfe80 ||
    (first & 0xff00) === 0xff00 ||
    (first & 0xffc0) === 0xfec0
  );
}

function isForbiddenAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return isForbiddenIPv4(address);
  if (family === 6) return isForbiddenIPv6(address);
  return true;
}

function isForbiddenHostname(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.test') ||
    host.endsWith('.invalid') ||
    host.endsWith('.example')
  );
}

async function validateTarget(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid URL'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https URLs are allowed');
  if (url.username || url.password) throw new Error('URL credentials are not allowed');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (isForbiddenHostname(hostname)) throw new Error('Local or reserved hostnames are not allowed');
  if (net.isIP(hostname)) {
    if (isForbiddenAddress(hostname)) throw new Error('Private or reserved IP addresses are not allowed');
  } else {
    let records;
    try { records = await dns.lookup(hostname, { all: true, verbatim: true }); }
    catch { throw new Error('Hostname could not be resolved'); }
    if (!records.length || records.some((r) => isForbiddenAddress(r.address))) {
      throw new Error('Hostname resolves to a private or reserved IP address');
    }
  }
  return url;
}

module.exports = { validateTarget, isForbiddenAddress, isForbiddenHostname };
