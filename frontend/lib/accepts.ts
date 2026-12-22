const extensionOf = (name: string) => `.${name.split('.').pop()?.toLowerCase() ?? ''}`;

export const isPdf = (file: File): boolean => file.type === 'application/pdf' || extensionOf(file.name) === '.pdf';

/** Browsers do not know the type of every file, so the name counts too. */
export const isAccepted = (file: File, accept: Record<string, string[]>): boolean =>
    Object.entries(accept).some(([type, extensions]) => extensions.includes(extensionOf(file.name)) || (type.endsWith('/*') ? file.type.startsWith(type.slice(0, -1)) : file.type === type));
