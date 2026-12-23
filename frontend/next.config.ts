import type { NextConfig } from 'next';
import type { webpack } from 'next/dist/compiled/webpack/webpack';

const isProduction = process.env.NODE_ENV === 'production';

// Everything runs from this origin. Next's inline bootstrap needs 'unsafe-inline';
// WebAssembly (pdf.js, qpdf, Tesseract, LibreOffice) needs 'wasm-unsafe-eval', and
// LibreOffice's Emscripten glue builds a few functions with eval.
const contentSecurityPolicy = [
    "default-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data: blob:",
    "connect-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
].join('; ');

const securityHeaders = [
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
    { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
    // Both are needed for SharedArrayBuffer, which LibreOffice's threads use.
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' },
    { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
    { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
    ...(isProduction ? [{ key: 'Content-Security-Policy', value: contentSecurityPolicy }] : []),
];

/** Writes the names of all build files to one list, which the service worker reads to save the app for offline use. */
class OfflineList {
    apply(compiler: webpack.Compiler) {
        const { Compilation, sources } = compiler.webpack;
        compiler.hooks.compilation.tap('OfflineList', (compilation: webpack.Compilation) => {
            compilation.hooks.processAssets.tap({ name: 'OfflineList', stage: Compilation.PROCESS_ASSETS_STAGE_REPORT }, (assets: Record<string, unknown>) => {
                const files = Object.keys(assets).filter((name) => /^static\/.+\.(m?js|css|woff2|wasm)$/.test(name)).map((name) => `/_next/${name}`);
                if (compilation.compiler === compiler) compilation.emitAsset('static/offline.json', new sources.RawSource(JSON.stringify(files)));
            });
        });
    }
}

const nextConfig: NextConfig = {
    devIndicators: false,
    // The pages learn at build time whether the cloud is set up, so they need not ask. The key stays on the server.
    env: { CLOUD_AI: process.env.ANTHROPIC_API_KEY ? 'on' : 'off' },
    poweredByHeader: false,
    serverExternalPackages: ['@sparticuz/chromium', 'puppeteer-core'],
    outputFileTracingIncludes: {
        '/api/html-to-pdf': ['./node_modules/@sparticuz/chromium/bin/**'],
    },
    webpack: (config, { isServer, webpack }) => {
        // The engines carry branches for Node that a browser never takes.
        if (!isServer) {
            config.resolve.fallback = { ...config.resolve.fallback, fs: false, 'fs/promises': false, path: false, module: false, crypto: false, url: false, os: false, https: false, http: false };
            config.plugins.push(new webpack.NormalModuleReplacementPlugin(/^node:/, (resource: { request: string }) => { resource.request = resource.request.slice(5); }));
        }
        if (!isServer) config.plugins.push(new OfflineList());
        return config;
    },
    async headers() {
        return [
            { source: '/:path*', headers: securityHeaders },
            { source: '/vendor/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=2592000' }] },
            { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
        ];
    },
};

export default nextConfig;
