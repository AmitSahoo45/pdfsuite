import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/** Everything that is not the public internet: private networks, this machine, cloud metadata, test ranges. */
const closed = new BlockList();
for (const [net, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) closed.addSubnet(net, prefix, 'ipv4');
// Addresses that carry an IPv4 address inside, and documentation ranges, within the public block 2000::/3.
for (const [net, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) closed.addSubnet(net, prefix, 'ipv6');
const open6 = new BlockList();
open6.addSubnet('2000::', 3, 'ipv6');

export const isPublicAddress = (address: string): boolean => {
    const family = isIP(address);
    if (family === 4) return !closed.check(address, 'ipv4');
    return family === 6 && open6.check(address, 'ipv6') && !closed.check(address, 'ipv6');
};

export class BlockedAddressError extends Error {
    constructor() {
        super('This address is not on the public internet.');
        this.name = 'BlockedAddressError';
    }
}

/**
 * Finds the address of a host and checks it. The caller must connect to the address that comes back, not to
 * the name: a second lookup could give another answer.
 */
export const resolvePublic = async (host: string): Promise<{ address: string; family: 4 | 6 }> => {
    const name = host.replace(/^\[|\]$/g, '');
    const answers = await lookup(name, { all: true, verbatim: false });
    // One private answer among public ones is a sign of an attack.
    if (answers.length === 0 || answers.some(({ address }) => !isPublicAddress(address))) throw new BlockedAddressError();
    return { address: answers[0].address, family: answers[0].family as 4 | 6 };
};

/** Reads what a person typed. Returns null when it is no web address that may be opened. */
export const readWebAddress = (typed: string): URL | null => {
    const text = typed.trim();
    if (text.length === 0 || text.length > 2048) return null;
    let url: URL;
    try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/]+:\d+(\/|$)/.test(text) ? text : `https://${text}`); } catch { return null; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host)) return isPublicAddress(host) ? url : null;
    return host.includes('.') && !/\.(local|internal|localhost|home|lan|arpa|test|invalid|onion)\.?$/i.test(host) ? url : null;
};
