/**
 * Fixed values of Sign in with ChatGPT with ChatGPT plan usage for open-source,
 * locally run apps (developers.openai.com/siwc/token-sharing-open-source).
 *
 * Every address here is OpenAI's own. Tokens of this flow are only ever sent
 * to these hosts; nothing in a profile can point them elsewhere.
 */

export const ISSUER = 'https://auth.openai.com'
export const AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize'
export const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token'
export const DISCOVERY_URL = 'https://auth.openai.com/.well-known/openid-configuration'

/** The API the plan grant is for (`resource` in every token request). */
export const RESOURCE = 'https://api.openai.com/v1'
export const RESPONSES_URL = 'https://api.openai.com/v1/responses'
export const MODELS_URL = 'https://api.openai.com/v1/models'

/** Where the user reviews this app's usage and limits. */
export const USAGE_URL = 'https://chatgpt.com/settings/usage'

/** First-time registration entry point — never saved, never used to exchange a code. */
export const DYNAMIC_CLIENT_ID = 'dynamic_agent_client'

/** The app's name as shown on the consent screen; the same on every install. */
export const AGENT_NAME = 'Leditor'

/** Identity scopes plus the plan-usage scopes. */
export const SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'resource.invoke',
  'chatgpt.tokens.use.direct'
]

/** The scope that actually allows inference on the user's plan. */
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct'

/** Loopback callback: host and path are fixed, only the port may vary. */
export const CALLBACK_HOST = '127.0.0.1'
export const CALLBACK_PATH = '/auth/callback'
export const PREFERRED_PORT = 1455

/** How long the browser sign-in may take before the attempt is dropped. */
export const SIGN_IN_TIMEOUT_MS = 5 * 60_000

/** Refresh this long before the access token expires. */
export const REFRESH_MARGIN_MS = 2 * 60_000

/** Hosts a token-bearing request may go to. */
export function isOpenAiAuthHost(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname === 'auth.openai.com'
  } catch {
    return false
  }
}
