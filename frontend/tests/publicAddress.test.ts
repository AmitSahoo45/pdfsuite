import { createServer, get } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';

import { startGuardedProxy } from '@/lib/server/guardedProxy';
import { isPublicAddress, readWebAddress, resolvePublic } from '@/lib/server/publicAddress';

describe('isPublicAddress', () => {
    it.each(['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '169.254.169.254', '100.100.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:8.8.8.8', '64:ff9b::a00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense'])('refuses %s', (address) => {
        expect(isPublicAddress(address)).toBe(false);
    });
    it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111'])('allows %s', (address) => {
        expect(isPublicAddress(address)).toBe(true);
    });
});

describe('readWebAddress', () => {
    it('adds https to a bare address', () => {
        expect(readWebAddress(' example.com/a?b=1 ')?.href).toBe('https://example.com/a?b=1');
        expect(readWebAddress('http://example.com')?.href).toBe('http://example.com/');
    });
    it.each(['', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://example.com', 'http://localhost', 'http://127.0.0.1', 'http://2130706433', 'http://0x7f.1', 'http://[::1]', 'http://user:pw@example.com', 'https://example.com:8443', 'http://printer.local', 'http://metadata.google.internal', 'intranet'])('refuses %s', (typed) => {
        expect(readWebAddress(typed)).toBeNull();
    });
});

describe('guarded proxy', () => {
    it('refuses this machine, for plain and for encrypted connections', async () => {
        const secret = createServer((_request, response) => response.end('secret'));
        await new Promise<void>((done) => { secret.listen(0, '127.0.0.1', done); });
        const { port } = secret.address() as AddressInfo;
        const proxy = await startGuardedProxy(1000);
        try {
            const plain = async (path: string) => new Promise<number | undefined>((done, fail) => { get({ host: '127.0.0.1', port: proxy.port, path }, (answer) => { answer.resume(); done(answer.statusCode); }).on('error', fail); });
            expect(await plain(`http://127.0.0.1:${port}/`)).toBe(403);
            expect(await plain('http://127.0.0.1/')).toBe(403);
            expect(await plain('http://localhost/')).toBe(403);
            const tunnel = async (target: string) => new Promise<string>((done, fail) => {
                const socket = connect(proxy.port, '127.0.0.1', () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
                socket.once('data', (data) => { done(data.toString().split('\r\n')[0]); socket.destroy(); });
                socket.on('error', fail);
            });
            expect(await tunnel(`127.0.0.1:${port}`)).toContain('403');
            expect(await tunnel('localhost:443')).toContain('403');
            expect(await tunnel('169.254.169.254:443')).toContain('403');
        } finally {
            proxy.close();
            secret.close();
        }
    });
    it('does not resolve names of this machine', async () => {
        await expect(resolvePublic('localhost')).rejects.toThrow(/public internet/);
    });
});
