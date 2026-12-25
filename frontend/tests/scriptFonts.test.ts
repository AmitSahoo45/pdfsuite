import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { fontkit } from '@/lib/fontkit';
import { scriptFontPath, scriptsIn } from '@/lib/scriptFonts';

const WORDS = {
    jp: 'ひらがな', kr: '한국어', sc: '简体', arabic: 'العربية', hebrew: 'עברית', bengali: 'বাংলা', gurmukhi: 'ਪੰਜਾਬੀ', gujarati: 'ગુજરાતી',
    oriya: 'ଓଡ଼ିଆ', tamil: 'தமிழ்', telugu: 'తెలుగు', kannada: 'ಕನ್ನಡ', malayalam: 'മലയാളം', thai: 'ภาษาไทย', lao: 'ພາສາລາວ',
    khmer: 'ភាសាខ្មែរ', georgian: 'ქართული', armenian: 'Հայերեն', ethiopic: 'አማርኛ', devanagari: 'हिन्दी',
};

describe('fonts for other writing systems', () => {
    it.each(Object.entries(WORDS))('has the letters of %s', (script, word) => {
        expect(scriptsIn(`Latin ${word} 12`)).toEqual([script]);
        const font = fontkit.create(readFileSync(`public${scriptFontPath(script)}`));
        expect([...word].filter((letter) => !font.hasGlyphForCodePoint(letter.codePointAt(0)!))).toEqual([]);
    });
});
