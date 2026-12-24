// Gives a server on this computer what Vercel adds around the app and the check for robots needs: the request, and the
// small script that writes the proof. cloud.mjs starts the server with it.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Server } from 'node:http';

const current = new AsyncLocalStorage();
globalThis[Symbol.for('@vercel/request-context')] = { get: () => current.getStore() };

const { emit } = Server.prototype;
Server.prototype.emit = function (name, ...details) {
    const pass = () => emit.call(this, name, ...details);
    if (name !== 'request') return pass();
    const [request, response] = details;
    if (request.url.includes('/a-4-a/c.js')) {
        response.writeHead(200, { 'Content-Type': 'text/javascript' }).end('window.V_C.push({ b: 0, v: "1", e: "proof", d: 0 });');
        return true;
    }
    return current.run({ headers: request.headers, url: `http://${request.headers.host}${request.url}`, mutateResponseHeadersBeforeFlush: () => { } }, pass);
};
