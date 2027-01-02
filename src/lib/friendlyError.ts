/**
 * People should never see code errors, Firebase codes or HTTP internals. Pages
 * across the app pass `error.message` straight into message.error(...), so the
 * translation happens where messages are shown (FriendlyMessages, installed in
 * App.tsx, and the static antd message / notification): text that reads like
 * a sentence written for a person is kept, anything technical is replaced with
 * plain language. The original stays in the console for whoever debugs it.
 */

type Rule = { test: RegExp; text: string }

/** Most specific first. */
const RULES: Rule[] = [
    { test: /offline|network|failed to fetch|\bload failed|err_(internet|network)|econn|unavailable|could not reach|net::/i, text: "We couldn't reach the server. Check your connection and try again." },
    { test: /unauthenticated|auth\/(id-token-expired|user-token-expired|requires-recent-login|invalid-user-token)|token (has )?expired|\b401\b/i, text: 'Your session has expired. Please sign in again.' },
    { test: /permission[-_ ]denied|insufficient permissions|not allowed|forbidden|\b403\b/i, text: "You don't have permission to do that. Ask an administrator if you need access." },
    { test: /resource[-_ ]exhausted|quota|too many requests|rate limit|\b429\b/i, text: 'The system is busy right now. Please try again in a moment.' },
    { test: /deadline[-_ ]exceeded|timed? ?out|timeout/i, text: 'That took too long. Please try again.' },
    { test: /not[-_ ]found|\b404\b|no document to update/i, text: "We couldn't find that. It may have been moved or removed." },
    { test: /already[-_ ]exists/i, text: 'That already exists.' },
    { test: /storage\/(object-not-found|unauthorized|canceled|quota-exceeded|retry-limit-exceeded)/i, text: "The file couldn't be processed. Please try again." },
    { test: /\b5\d\d\b|internal server error|bad gateway|service unavailable/i, text: 'Something went wrong on our side. Please try again shortly.' }
]

const GENERIC = 'Something went wrong. Please try again.'

/** Signs that text was written for a developer, not a person. */
const TECHNICAL = [
    /\b[A-Za-z]+Error\b/, // TypeError, FirebaseError, ReferenceError...
    /\b(auth|storage|firestore|functions|app|messaging)\/[a-z-]+/,
    /is not a function|is not defined|cannot read propert|cannot set propert|undefined|\bnull\b|\bNaN\b|\[object /i,
    /unexpected token|json|syntax|stack|at \S+ \(|\.tsx?|\.jsx?\b|webpack|vite|chunk/i,
    /permission[-_]denied|failed[-_]precondition|invalid[-_]argument|resource[-_]exhausted|deadline[-_]exceeded|unauthenticated|not[-_]found|already[-_]exists|aborted|out[-_]of[-_]range|unimplemented|data[-_]loss/i,
    /\(\d{3}\)|\b(status|code)\s*:?\s*\d{3}\b|\b(GET|POST|PUT|PATCH|DELETE)\b|https?:\/\/|\bCORS\b|\bHTTP\b/i,
    /[{}<>]|=>|\w+\.\w+\(|_[a-z]+_|[a-z][A-Z][a-z]+[A-Z]/, // code-shaped fragments, camelCase chains
    /firebase|firestore|failed to fetch|\bload failed|network[- ]?(error|request)|no document to update|quota|[a-z]+\/[a-z]+\/[a-z]/i // platform and path leaks (letters only, so dates pass)
]

const looksTechnical = (text: string) => TECHNICAL.some(rule => rule.test(text))

const friendlyFor = (text: string) => RULES.find(rule => rule.test.test(text))?.text || GENERIC

/**
 * Text safe to show a person. Human sentences pass through; technical text is
 * translated. "Could not save: permission-denied" keeps its human lead-in:
 * "Could not save. You don't have permission to do that…".
 */
export const toFriendlyText = (raw: unknown): string => {
    const text = (typeof raw === 'string' ? raw : raw instanceof Error ? raw.message : String(raw ?? '')).trim()
    if (!text) return GENERIC
    if (!looksTechnical(text)) return text
    const split = text.match(/^([^:]{3,80}?)\s*[:\-–—]\s+(.+)$/)
    if (split && !looksTechnical(split[1])) {
        const lead = split[1].replace(/[.\s]+$/, '')
        return `${lead}. ${friendlyFor(split[2])}`
    }
    if (typeof console !== 'undefined') console.warn('[friendly-error] shown to the user as plain text:', text)
    return friendlyFor(text)
}

/** Message content (string or node) made safe; React nodes are left as written. */
export const friendlyContent = <T,>(content: T): T | string =>
    typeof content === 'string' ? toFriendlyText(content) : content
