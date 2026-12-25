import { ENGINES } from './engineAssets';

/** Writing systems that Noto Sans does not cover, each with its own font file in /vendor. */
const SCRIPTS: [string, RegExp][] = [
    ['jp', /[\u3040-\u30ff]/], ['kr', /[\u1100-\u11ff\uac00-\ud7af]/], ['sc', /[\u3400-\u9fff\uf900-\ufaff]/],
    ['arabic', /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/], ['hebrew', /[\u0590-\u05ff\ufb1d-\ufb4f]/],
    ['bengali', /[\u0980-\u09ff]/], ['gurmukhi', /[\u0a00-\u0a7f]/], ['gujarati', /[\u0a80-\u0aff]/], ['tamil', /[\u0b80-\u0bff]/],
    ['telugu', /[\u0c00-\u0c7f]/], ['kannada', /[\u0c80-\u0cff]/], ['malayalam', /[\u0d00-\u0d7f]/], ['thai', /[\u0e00-\u0e7f]/],
    ['oriya', /[\u0b00-\u0b7f]/], ['lao', /[\u0e80-\u0eff]/], ['khmer', /[\u1780-\u17ff]/], ['georgian', /[\u10a0-\u10ff]/], ['armenian', /[\u0530-\u058f]/],
    ['ethiopic', /[\u1200-\u137f]/], ['devanagari', /[\u0900-\u097f]/],
];

export const scriptsIn = (text: string): string[] => SCRIPTS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);

export const scriptFontPath = (script: string): string => `${ENGINES.fonts}/${script}.ttf`;
