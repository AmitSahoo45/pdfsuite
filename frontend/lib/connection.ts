/** Code or an engine could not be fetched. The file is not to blame. */
export class ConnectionError extends Error {
    override name = 'ConnectionError';
}

export const isConnectionProblem = (error: unknown): boolean =>
    error instanceof Error
    && (['ConnectionError', 'ChunkLoadError'].includes(error.name) || /failed to fetch|failed to load|network ?error|load failed|loading chunk|dynamically imported/i.test(error.message));
