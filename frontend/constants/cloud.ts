/** All of them have to be there, or the cloud stays off: the key of the Claude Console, and the store that counts what Claude costs. */
export const CLOUD_SETTINGS = ['CLAUDE_API_KEY', 'KV_REST_API_URL', 'KV_REST_API_TOKEN'];

/** True for every Claude model. Some, such as Opus 5.6, always keep it for the full 30 days. */
export const KEPT_BY_ANTHROPIC = 'Anthropic does not train on the text. It deletes it after 30 days or sooner, unless its safety checks flag it or the law requires it to keep it.';
