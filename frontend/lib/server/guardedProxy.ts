import { createServer, request as httpRequest, type IncomingMessage } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

import { resolvePublic } from './publicAddress';

export interface GuardedProxy {
    port: number;
    /** True once the byte limit was reached. */
    spent: () => boolean;
    close: () => void;
}

const HOP = new Set(['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

/**
 * The only way out for the browser that prints web pages. Every connection, also from redirects, frames and
 * scripts, is looked up here once, checked, and made to exactly the address that was checked.
 */
export const startGuardedProxy = async (maxBytes: number): Promise<GuardedProxy> => {
    let used = 0;
    const sockets = new Set<Duplex>();
    const track = <Kind extends Duplex>(socket: Kind): Kind => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => socket.destroy());
        return socket;
    };
    const meter = (stream: Duplex | IncomingMessage) => stream.on('data', (chunk: Buffer) => {
        used += chunk.length;
        if (used > maxBytes) sockets.forEach((socket) => socket.destroy());
    });

    const server = createServer(async (request, response) => {
        const refuse = (status: number) => { if (!response.headersSent) response.writeHead(status); response.end(); };
        try {
            const url = new URL(request.url ?? '');
            if (url.protocol !== 'http:' || url.port || used > maxBytes) return refuse(403);
            const { address, family } = await resolvePublic(url.hostname);
            const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !HOP.has(name)));
            const outgoing = httpRequest({ host: address, family, port: 80, method: request.method, path: `${url.pathname}${url.search}`, headers: { ...headers, host: url.host }, timeout: 20_000 }, (incoming) => {
                response.writeHead(incoming.statusCode ?? 502, Object.fromEntries(Object.entries(incoming.headers).filter(([name]) => !HOP.has(name))));
                meter(incoming);
                incoming.pipe(response);
                incoming.on('error', () => response.destroy());
            });
            outgoing.on('timeout', () => outgoing.destroy());
            outgoing.on('error', () => refuse(502));
            request.pipe(outgoing);
        } catch {
            refuse(403);
        }
    });
    server.on('connection', (socket: Socket) => track(socket));
    server.on('connect', async (request: IncomingMessage, client: Duplex, head: Buffer) => {
        track(client);
        try {
            const target = new URL(`https://${request.url}`);
            // 443 is the default and therefore not part of the URL.
            if (target.port || used > maxBytes) throw new Error('port');
            const { address, family } = await resolvePublic(target.hostname);
            const upstream = track(connect({ host: address, family, port: 443, timeout: 20_000 }));
            upstream.on('connect', () => {
                client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
                if (head.length > 0) upstream.write(head);
                meter(upstream);
                upstream.pipe(client);
                client.pipe(upstream);
            });
            upstream.on('timeout', () => upstream.destroy());
            upstream.on('close', () => client.destroy());
            client.on('close', () => upstream.destroy());
        } catch {
            client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        }
    });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    return {
        port: (server.address() as AddressInfo).port,
        spent: () => used > maxBytes,
        close: () => { sockets.forEach((socket) => socket.destroy()); server.close(); },
    };
};
