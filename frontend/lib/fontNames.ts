/** Fonts inside PDFs have print-shop names; Office needs one that people have installed. */
const KNOWN: [RegExp, string][] = [
    [/^times|^tinos|^nimbus ?rom|^cmr|^cmb|^cmti|^sfrm|^lmroman|^stix|^liberation ?serif/i, 'Times New Roman'],
    [/^helvetica|^arial|^nimbus ?san|^liberation ?sans|^cmss|^arimo/i, 'Arial'],
    [/^courier|^cmtt|^liberation ?mono|^cousine|^nimbus ?mono/i, 'Courier New'],
    [/^calibri|^carlito/i, 'Calibri'],
    [/^cambria|^caladea/i, 'Cambria'],
    [/^georgia/i, 'Georgia'], [/^verdana/i, 'Verdana'], [/^tahoma/i, 'Tahoma'], [/^trebuchet/i, 'Trebuchet MS'],
    [/^garamond|^ebgaramond/i, 'Garamond'], [/^segoe/i, 'Segoe UI'], [/^consolas/i, 'Consolas'], [/^palatino/i, 'Palatino Linotype'],
    [/^mangal|^nirmala|devanagari/i, 'Nirmala UI'],
];

export const officeFont = (name: string, mono = false): string => {
    const trimmed = name.trim();
    const known = KNOWN.find(([pattern]) => pattern.test(trimmed));
    if (known) return known[1];
    if (mono) return 'Courier New';
    // Names such as "g_d0_f1", "F1" or "ABCDEF" are internal and exist nowhere.
    return /^(g_d|[a-z]{0,3}\d+$)/i.test(trimmed) || trimmed.length < 3 ? 'Arial' : trimmed;
};
