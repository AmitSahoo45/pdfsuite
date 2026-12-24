/** White paper on a white sheet would not be seen, so there its band gets a tint. The dark theme has its own bands. */
export const tintWhite = (stock: string): string => (stock === 'white' ? 'not-dark:[--band:#dfe5f8]!' : '');
