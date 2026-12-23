export const revokeBlobUrl = (url?: string | null) => {
    if (url?.startsWith('blob:'))
        URL.revokeObjectURL(url);
};
