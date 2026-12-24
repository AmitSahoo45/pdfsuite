/** PDFs carry their marks at both ends, so long files need not be read as a whole. */
const LOOK_AT = 64 * 1024;

const MARKS = /%PDF|%%EOF|\d\s\d+\sobj/;

/** False when only the name says PDF. A damaged file still has some of the marks, so it may be worth a repair. */
export const looksLikePdf = async (file: Blob): Promise<boolean> => {
    const ends = [file.slice(0, LOOK_AT), file.slice(Math.max(LOOK_AT, file.size - LOOK_AT))];
    // Latin-1 keeps every byte, whatever else is in the file.
    const texts = await Promise.all(ends.map(async (end) => new TextDecoder('latin1').decode(await end.arrayBuffer())));
    return texts.some((text) => MARKS.test(text));
};
