/** True where the options of a tool stand below the files or the page instead of beside them. */
export const isSmallScreen = (): boolean => !window.matchMedia('(min-width: 64rem)').matches;
