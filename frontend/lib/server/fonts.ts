import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** What pages ask for, and the free font that takes its place: nearly the same shapes, and exactly the widths of Arial, Times New Roman and Courier New. */
const STAND_INS = {
    Arimo: ['sans-serif', 'Arial', 'Helvetica', 'Helvetica Neue', 'Verdana', 'Tahoma', 'Segoe UI', 'Calibri'],
    Tinos: ['serif', 'Times New Roman', 'Times', 'Georgia', 'Cambria'],
    Cousine: ['monospace', 'Courier New', 'Courier', 'Consolas', 'Menlo', 'Monaco'],
};

/**
 * Tells Chrome where its fonts are. The server has none of its own, and @sparticuz/chromium brings only Open Sans:
 * without the fonts here, a page in Hindi is saved without its text. next.config.ts says which files come along.
 */
export const writeFontSettings = (): string => {
    const folders = [path.join(tmpdir(), 'fonts'), [process.cwd(), 'node_modules', '@expo-google-fonts'].join('/')];
    const file = path.join(tmpdir(), 'page-fonts.conf');
    writeFileSync(file, `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
${folders.map((folder) => `    <dir>${folder}</dir>`).join('\n')}
    <cachedir>${path.join(tmpdir(), 'fonts-cache')}</cachedir>
${Object.entries(STAND_INS).flatMap(([name, wanted]) => wanted.map((family) => `    <alias binding="same"><family>${family}</family><prefer><family>${name}</family></prefer></alias>`)).join('\n')}
</fontconfig>
`);
    return file;
};
