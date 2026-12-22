export interface Language {
    code: string;
    name: string;
    /** The built-in translator of Chrome knows it. */
    device: boolean;
}

/** Every language here has a font in /vendor/fonts, so its text can be written into a PDF. */
export const LANGUAGES: Language[] = [
    { code: 'ar', name: 'Arabic', device: true }, { code: 'bn', name: 'Bengali', device: true }, { code: 'bg', name: 'Bulgarian', device: true },
    { code: 'zh', name: 'Chinese (Simplified)', device: true }, { code: 'hr', name: 'Croatian', device: true }, { code: 'cs', name: 'Czech', device: true },
    { code: 'da', name: 'Danish', device: true }, { code: 'nl', name: 'Dutch', device: true }, { code: 'en', name: 'English', device: true },
    { code: 'fi', name: 'Finnish', device: true }, { code: 'fr', name: 'French', device: true }, { code: 'de', name: 'German', device: true },
    { code: 'el', name: 'Greek', device: true }, { code: 'gu', name: 'Gujarati', device: false }, { code: 'he', name: 'Hebrew', device: true },
    { code: 'hi', name: 'Hindi', device: true }, { code: 'hu', name: 'Hungarian', device: true }, { code: 'id', name: 'Indonesian', device: true },
    { code: 'it', name: 'Italian', device: true }, { code: 'ja', name: 'Japanese', device: true }, { code: 'kn', name: 'Kannada', device: true },
    { code: 'ko', name: 'Korean', device: true }, { code: 'lt', name: 'Lithuanian', device: true }, { code: 'ml', name: 'Malayalam', device: false },
    { code: 'mr', name: 'Marathi', device: true }, { code: 'no', name: 'Norwegian', device: true }, { code: 'pl', name: 'Polish', device: true },
    { code: 'pt', name: 'Portuguese', device: true }, { code: 'pa', name: 'Punjabi', device: false }, { code: 'ro', name: 'Romanian', device: true },
    { code: 'ru', name: 'Russian', device: true }, { code: 'sk', name: 'Slovak', device: true }, { code: 'sl', name: 'Slovenian', device: true },
    { code: 'es', name: 'Spanish', device: true }, { code: 'sv', name: 'Swedish', device: true }, { code: 'ta', name: 'Tamil', device: true },
    { code: 'te', name: 'Telugu', device: true }, { code: 'th', name: 'Thai', device: true }, { code: 'tr', name: 'Turkish', device: true },
    { code: 'uk', name: 'Ukrainian', device: true }, { code: 'vi', name: 'Vietnamese', device: true },
];

export const languageName = (code: string): string => LANGUAGES.find((language) => language.code === code)?.name ?? code;
