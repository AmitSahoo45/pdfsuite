import { randomUUID } from 'node:crypto';

import type { NextConfig } from 'next';
import type { webpack } from 'next/dist/compiled/webpack/webpack';

import { CLOUD_SETTINGS } from './constants/cloud';

const isProduction = process.env.NODE_ENV === 'production';

// The service worker reads the build from this header, to keep pages and the code they need together.
const build = process.env.PDFSUITE_BUILD ??= randomUUID();

const missing = CLOUD_SETTINGS.filter((name) => !process.env[name]);
if (missing.length > 0 && missing.length < CLOUD_SETTINGS.length) console.warn(`The cloud AI stays off, because ${missing.join(' and ')} is missing.`);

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

/** Code of Next's older router and polyfills for old browsers. */
const NEVER_USED = /^static\/chunks\/(pages\/|(framework|main|polyfills)-(?!app))/;

/** Writes the names of the build files to one list, which the service worker reads to save the app on a device. */
class OfflineList {
    constructor(private readonly build: string) { }

    apply(compiler: webpack.Compiler) {
        const { Compilation, sources } = compiler.webpack;
        compiler.hooks.compilation.tap('OfflineList', (compilation: webpack.Compilation) => {
            compilation.hooks.processAssets.tap({ name: 'OfflineList', stage: Compilation.PROCESS_ASSETS_STAGE_REPORT }, (assets: Record<string, unknown>) => {
                const files = Object.keys(assets).filter((name) => /^static\/.+\.(m?js|css|woff2|wasm)$/.test(name) && !NEVER_USED.test(name))
                    // Next writes the addresses of its scripts this way, so a saved file is found under the same one.
                    .map((name) => `/_next/${name.split('/').map(encodeURIComponent).join('/')}`);
                if (compilation.compiler === compiler) compilation.emitAsset('static/offline.json', new sources.RawSource(JSON.stringify({ build: this.build, files })));
            });
        });
    }
}

const nextConfig: NextConfig = {
    generateBuildId: () => build,
    devIndicators: false,
    // The pages learn at build time whether the cloud is set up, so they need not ask. The key stays on the server.
    env: { CLOUD_AI: missing.length === 0 ? 'on' : 'off' },
    poweredByHeader: false,
    serverExternalPackages: ['@sparticuz/chromium', 'puppeteer-core'],
    outputFileTracingIncludes: {
        '/api/html-to-pdf': [
            './node_modules/@sparticuz/chromium/bin/**',
            // The fonts of the server, see lib/server/fonts.ts. Bold letters of other scripts are made from the regular ones.
            './node_modules/@expo-google-fonts/*/400Regular/*.ttf',
            './node_modules/@expo-google-fonts/{arimo,tinos,cousine}/{400Regular_Italic,700Bold,700Bold_Italic}/*.ttf',
        ],
    },
    experimental: {
        // Pages only change with a new version, so a page that was fetched ahead stays good for as long as a tab is likely to be open.
        staleTimes: { static: 86_400 },
    },
    webpack: (config, { buildId, dev, isServer, webpack }) => {
        // The cache on disk can give a worker the chunk numbers of an earlier build. The worker then takes a tool it never loaded for loaded, and that tool fails.
        if (!isServer && !dev) config.cache = Object.freeze({ type: 'memory' });
        // The engines carry branches for Node that a browser never takes.
        if (!isServer) {
            config.resolve.fallback = { ...config.resolve.fallback, fs: false, 'fs/promises': false, path: false, module: false, crypto: false, url: false, os: false, https: false, http: false };
            config.plugins.push(new webpack.NormalModuleReplacementPlugin(/^node:/, (resource: { request: string }) => { resource.request = resource.request.slice(5); }));
        }
        if (!isServer) config.plugins.push(new OfflineList(buildId));
        return config;
    },
    async headers() {
        return [
            { source: '/:path*', headers: [...securityHeaders, { key: 'X-Build', value: build }] },
            // Engines get a new address when they change. A font in public/fonts that changes needs a new name.
            { source: '/:folder(vendor|fonts)/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
            { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
        ];
    },
};

export default nextConfig;
