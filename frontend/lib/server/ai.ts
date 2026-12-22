import type { GatewayProviderOptions } from '@ai-sdk/gateway';
import { APICallError, NoObjectGeneratedError, NoOutputGeneratedError } from 'ai';

import { PublicError } from './requests';

/**
 * The cloud is off until the owner turns it on, because every request costs money:
 * set AI_GATEWAY_API_KEY, or AI_CLOUD=on on Vercel, where the deployment signs in by itself.
 */
export const isCloudReady = (): boolean => Boolean(process.env.AI_GATEWAY_API_KEY) || (process.env.AI_CLOUD === 'on' && Boolean(process.env.VERCEL));

export const cloudModel = (): string => process.env.AI_GATEWAY_MODEL || 'anthropic/claude-opus-5.6';

export const requireCloud = (): void => {
    if (!isCloudReady()) throw new PublicError('The cloud is not set up on this site.', 503);
};

/** Shared settings: little reasoning, and only providers that do not train on what they get. */
export const cloudSettings = {
    reasoning: 'low',
    maxRetries: 2,
    providerOptions: { gateway: { disallowPromptTraining: true } satisfies GatewayProviderOptions },
} as const;

export const explainCloud = (error: unknown): unknown => {
    if (error instanceof PublicError) return error;
    if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) return new PublicError('The AI gave no usable answer for this text. Try again.', 502);
    const status = APICallError.isInstance(error) ? error.statusCode : (error as { statusCode?: number } | null)?.statusCode;
    if (status === 402 || status === 429) return new PublicError('The AI is at its limit right now. Try again later.', 503);
    return error;
};
