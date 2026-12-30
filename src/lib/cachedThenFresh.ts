import {
    getDoc,
    getDocFromCache,
    getDocs,
    getDocsFromCache,
    type DocumentReference,
    type DocumentSnapshot,
    type Query,
    type QuerySnapshot
} from 'firebase/firestore'

/**
 * "Show saved data first, then refresh" for dashboards.
 *
 * A dashboard's load runs twice with the same queries and the same maths:
 *
 *   - source 'cache': answered from the on-device Firestore cache (src/firebase.ts),
 *     so a returning user sees figures at once. Render it, with an "Updating..." hint.
 *   - source 'server': the normal read. Always runs, always replaces what the cache
 *     pass showed, and is the only pass allowed to write, notify or decide anything.
 *
 * Cached answers can be incomplete: a query from the cache returns whichever
 * matching documents happen to be on the device (some only because another screen
 * loaded them), and resolves EMPTY rather than failing when it has never been run.
 * That is why the server pass always follows, and why reads the screen cannot do
 * without pass `emptyIsMiss` -- an empty cached result then fails the cache pass,
 * and the dashboard waits for the server exactly as it did before.
 */
export type ReadSource = 'cache' | 'server'

/** The cache cannot stand in for the server for this read. Callers treat it as silent. */
export class CacheMissError extends Error {
    constructor(what = 'query') {
        super(`No usable cached result for ${what}`)
        this.name = 'CacheMissError'
    }
}

/** getDocs, or getDocsFromCache in the cache pass. */
export async function readDocs<T>(
    q: Query<T>,
    source: ReadSource,
    options: { emptyIsMiss?: boolean } = {}
): Promise<QuerySnapshot<T>> {
    if (source === 'server') return getDocs(q)
    const snap = await getDocsFromCache(q)
    if (options.emptyIsMiss && snap.empty) throw new CacheMissError()
    return snap
}

/**
 * getDoc, or getDocFromCache in the cache pass. The cache read throws when the
 * document has never been fetched; one the server said does not exist comes back
 * with exists() false, as getDoc would.
 */
export function readDoc<T>(ref: DocumentReference<T>, source: ReadSource): Promise<DocumentSnapshot<T>> {
    return source === 'server' ? getDoc(ref) : getDocFromCache(ref)
}
