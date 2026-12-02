export const TEXT_LINE_HEIGHT = 1.25;

let measureContext: CanvasRenderingContext2D | null = null;

export const measureUiText = (value: string, fontSize: number, bold: boolean): number => {
    if (typeof document === 'undefined')
        return value.length * fontSize * 0.55;

    if (!measureContext) {
        const canvas = document.createElement('canvas');
        measureContext = canvas.getContext('2d');
    }
    if (!measureContext)
        return value.length * fontSize * 0.55;

    measureContext.font = `${bold ? 700 : 400} ${fontSize}px "Noto Sans", Montserrat, sans-serif`;
    return measureContext.measureText(value).width;
};

export const wrapOverlayContent = (
    content: string,
    width: number,
    fontSize: number,
    bold: boolean
): string[] =>
    wrapTextLines(
        content,
        (value) => measureUiText(value, fontSize, bold),
        Math.max(8, width)
    );

export const wrapTextLines = (
    text: string,
    measure: (value: string) => number,
    maxWidth: number
): string[] => {
    const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
    const lines: string[] = [];
    const width = Math.max(1, maxWidth);

    for (const paragraph of paragraphs) {
        if (paragraph.length === 0) {
            lines.push('');
            continue;
        }

        const words = paragraph.split(/\s+/);
        let current = '';

        for (const word of words) {
            if (!word)
                continue;

            const candidate = current ? `${current} ${word}` : word;
            if (measure(candidate) <= width) {
                current = candidate;
                continue;
            }

            if (current)
                lines.push(current);

            if (measure(word) <= width) {
                current = word;
                continue;
            }

            let chunk = '';
            for (const char of word) {
                const nextChunk = chunk + char;
                if (chunk && measure(nextChunk) > width) {
                    lines.push(chunk);
                    chunk = char;
                } else {
                    chunk = nextChunk;
                }
            }
            current = chunk;
        }

        if (current)
            lines.push(current);
    }

    return lines.length > 0 ? lines : [''];
};
