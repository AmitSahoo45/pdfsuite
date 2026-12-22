import { DEFAULT_EDIT_OPTIONS, applyOverlays, type EditOptions } from './edit';

export type SignOptions = EditOptions;

export const DEFAULT_SIGN_OPTIONS: SignOptions = DEFAULT_EDIT_OPTIONS;

export const run = applyOverlays('signed');
