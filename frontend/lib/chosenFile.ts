/** A file that was there when it was added and cannot be read any more. */
export class FileGoneError extends Error {
    override name = 'FileGoneError';
}

/**
 * Reads a file that somebody chose. The browser refuses when it was changed, moved or deleted since,
 * and explains that in words of its own, such as "permission problems".
 */
export const readChosen = async (file: Blob): Promise<ArrayBuffer> => {
    try {
        return await file.arrayBuffer();
    } catch (error) {
        if (error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'NotReadableError'))
            throw new FileGoneError('This file was changed, moved or deleted after you added it. Remove it here and add it again.');
        throw error;
    }
};
