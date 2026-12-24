/** Every colour that is offered as a button, with the name that is shown and read out for it. */
export const COLOUR_NAMES = {
    '#000000': 'Black',
    '#0a0a0a': 'Black',
    '#5a5a5a': 'Grey',
    '#f5f5f5': 'Light grey',
    '#ffffff': 'White',
    '#b8102f': 'Red',
    '#7a1022': 'Dark red',
    '#001489': 'Blue',
    '#1b2f9e': 'Blue',
    '#00603a': 'Green',
    '#fde047': 'Yellow',
    '#86efac': 'Light green',
    '#93c5fd': 'Light blue',
    '#f9a8d4': 'Pink',
} as const;

/** The type makes sure that no button comes without a name. */
export type NamedColour = keyof typeof COLOUR_NAMES;
