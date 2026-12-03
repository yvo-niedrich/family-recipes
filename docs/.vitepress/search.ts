/**
 * Indexes each page as a single search entry (instead of one per heading), so a
 * recipe shows up once in the results and links to the page, not to "#zutaten".
 * Build-time only: VitePress strips `_`-prefixed search options from the client.
 */
export function splitIntoPage(_file: string, html: string) {
    const stripTags = (s: string) => s.replace(/<[^>]*>/g, '')
    // The h1 is "Title<a class="header-anchor" ...>​</a>"; drop the anchor before stripping tags.
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)
    const title = h1 ? stripTags(h1[1].replace(/<a[^>]*class="header-anchor"[\s\S]*?<\/a>/i, '')).trim() : ''
    const text = stripTags(h1 ? html.replace(h1[0], ' ') : html).replace(/\s+/g, ' ').trim()
    return title || text ? [{ anchor: '', titles: title ? [title] : [], text }] : []
}

/**
 * MiniSearch term processor, applied to the indexed text (at build time) and
 * to the search query (in the browser).
 *
 * VitePress ships this function to the client via `fn.toString()`, so it must
 * stay fully self-contained: no imports and no references to outer variables.
 */
export function processTerm(term: string): string | null {
    // Generic German stopwords plus recipe vocabulary that appears in nearly
    // every recipe ("Zutaten", "Stufe", ...). Written in normalized form
    // (lowercase, ä→ae, ö→oe, ü→ue, ß→ss). Ingredients are deliberately NOT
    // listed here, so "Zucker" or "Butter" stay searchable.
    const STOPWORDS = new Set([
        'aber', 'alle', 'allem', 'allen', 'aller', 'alles', 'als', 'also', 'am', 'an', 'ander', 'andere', 'anderen',
        'auch', 'auf', 'aus', 'bei', 'beim', 'bis', 'bevor', 'bin', 'bist', 'da', 'dabei', 'dadurch', 'dafuer', 'damit',
        'dann', 'darauf', 'darin', 'darueber', 'das', 'dass', 'dazu', 'dem', 'den', 'denn', 'der', 'des', 'dich', 'die',
        'dies', 'diese', 'diesem', 'diesen', 'dieser', 'dieses', 'dir', 'doch', 'dort', 'du', 'durch', 'ein', 'eine',
        'einem', 'einen', 'einer', 'eines', 'er', 'es', 'etwas', 'euch', 'fuer', 'gegen', 'hat', 'hatte', 'ich', 'ihm',
        'ihn', 'ihr', 'im', 'in', 'ins', 'ist', 'ja', 'je', 'jede', 'jedem', 'jeden', 'jeder', 'jedes', 'kann', 'kein',
        'keine', 'man', 'mehr', 'mit', 'muss', 'nach', 'nicht', 'noch', 'nun', 'nur', 'ob', 'oder', 'ohne', 'sehr',
        'sein', 'sich', 'sie', 'sind', 'so', 'solange', 'sowie', 'um', 'und', 'uns', 'unter', 'viel', 'vom', 'von',
        'vor', 'wenn', 'werden', 'wie', 'wieder', 'wird', 'wir', 'wo', 'zu', 'zum', 'zur', 'zwischen',
        // recipe vocabulary (from the previous search index)
        'zutaten', 'anweisungen', 'zubereitung', 'ingredients', 'instructions', 'gramm', 'kilo', 'zugeben',
        'hinzugeben', 'minuten', 'min', 'sek', 'geben', 'anschliessend', 'danach', 'alternative', 'dazugeben',
        'vorsichtig', 'bedarf', 'serviervorschlag', 'zwischenzeit', 'linkslauf', 'stufe', 'etwa', 'ca', 'circa',
        'optional', 'jeweils', 'beides', 'weiteren', 'weiteres', 'zubereitungszeit', 'verwenden', 'benoetigt',
        'benoetigen', 'benoetigst', 'fuegen', 'hinzugefuegt', 'moeglichst', 'kcal', 'kalorien', 'zwei', 'drei',
        'vier', 'fuenf', 'zehn', 'el', 'tl', 'g', 'kg', 'ml', 'l', 'msp', 'stk', 'stueck',
    ]);

    // Ingredient names that the stemmer would mangle.
    const STEMMING_EXCEPTIONS = new Set(['chicoree']);

    function stem(word: string): string {
        // Plurals like Zwiebeln/Kartoffeln/Nudeln → singular
        if (word.endsWith('eln')) return word.slice(0, -1);
        for (const suffix of ['ern', 'er', 'em', 'en', 'es', 'e']) {
            if (word.endsWith(suffix)) {
                word = word.slice(0, -suffix.length);
                break;
            }
        }
        for (const suffix of ['nd', 'ig', 'isch', 'lich', 'heit', 'keit', 'ung']) {
            if (word.endsWith(suffix)) {
                word = word.slice(0, -suffix.length);
                break;
            }
        }
        if (word.endsWith('keit')) {
            word = word.slice(0, -4);
            if (word.endsWith('ig') || word.endsWith('lich')) word = word.slice(0, -2);
        } else if (word.endsWith('lich') || word.endsWith('heit')) {
            word = word.slice(0, -4);
        } else if (word.endsWith('ung')) {
            word = word.slice(0, -3);
        }
        return word;
    }

    const normalized = term
        .toLowerCase()
        .replace(/ß/g, 'ss')
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '');

    if (normalized.length < 2 || /^\d/.test(normalized) || STOPWORDS.has(normalized)) return null;
    if (STEMMING_EXCEPTIONS.has(normalized)) return normalized;

    // Never stem a word down to nothing useful ("Ei" → "", "Tee" → "t").
    const stemmed = stem(normalized);
    return stemmed.length >= 3 ? stemmed : normalized;
}

/**
 * Index-time term processor that also indexes the head noun of compound words
 * in recipe titles: "Ofenkürbis" → "ofenkuerbis" + "kuerbis", so a search for
 * "Kürbis" counts as a title match. Prefix search already covers the front
 * ("Ziege" → "Ziegenkäse"); this covers the end.
 *
 * The dictionary is the recipes' own nouns (capitalized words): a title word
 * is split only if it ends in a noun used elsewhere (≥ 4 characters, after
 * processTerm), the longest such ending wins. Only the title field is split:
 * in the recipe text it adds mostly noise ("Saft" → every "Zitronensaft",
 * "Form" → every "Springform").
 *
 * Build-time only. VitePress also ships `miniSearch.options` to the browser,
 * where this function can't run (it closes over the dictionary), so the query
 * side must use `searchOptions.processTerm`.
 */
export function compoundTerms(texts: string[]) {
    const SPLIT = /[\n\r\p{Z}\p{P}]+/u // MiniSearch's default tokenizer
    const isNoun = (word: string) => /^\p{Lu}\p{Ll}/u.test(word)

    const nouns = new Set<string>()
    for (const text of texts) {
        for (const word of text.split(SPLIT)) {
            const term = isNoun(word) && processTerm(word)
            if (term) nouns.add(term)
        }
    }

    function head(word: string): string | undefined {
        for (let i = 3; i <= word.length - 4; i++) {
            const term = processTerm(word.slice(i))
            if (term && term.length >= 4 && nouns.has(term)) return term
        }
    }

    return function indexTerm(word: string, field?: string): string | string[] | null {
        const term = processTerm(word)
        if (!term || field !== 'title' || word.length < 8 || !isNoun(word)) return term
        const h = head(word)
        return h && h !== term ? [term, h] : term
    }
}

/**
 * MiniSearch fuzzy option: how many typos a (processed) query term may have.
 *
 * Short stems are left exact: with a flat `fuzzy: 0.2`, "Ziege" → "zieg"
 * matched "zieh" (from "ziehen lassen") and ranked a recipe without goat
 * cheese first. Prefix search still finds compounds like "Ziegenkäse".
 *
 * Shipped to the browser via `toString()` like processTerm: keep it
 * self-contained.
 */
export function fuzzy(term: string): number | false {
    return term.length >= 6 ? 0.2 : false
}

/**
 * Patches VitePress's search box (VPLocalSearchBox.vue) in two places:
 *
 * - Highlighting: VitePress marks the matched index terms as raw substrings.
 *   Those are stemmed and normalized ("rot", "bet", "moehr"), so "Rote Bete"
 *   got highlighted as "[Rot]e [Bet]e" and "Möhren" not at all. Instead, mark
 *   every whole word whose processTerm() is one of the matched terms, or a
 *   compound ending in one ("Ofenkürbis").
 * - "Details anzeigen": splitIntoPage indexes pages without an anchor, so the
 *   result ids have no "#". VitePress assumes one (chopping off the last
 *   character of the path) and looks excerpts up by heading anchor only.
 *   Use the whole page (minus the title) as the excerpt for anchor-less ids.
 *
 * Fails the build if VitePress changes a patched line, so an update can't
 * silently undo it.
 */
export function patchSearchBox() {
    const patches: [string, string][] = [
        [
            'mark.value?.markRegExp(formMarkRegex(terms), { done: r })',
            `mark.value?.markRegExp(/[\\p{L}\\p{N}]+/gu, {
            filter: (_node, word) => {
              const options = theme.value.search?.provider === 'local' && theme.value.search.options?.miniSearch?.searchOptions
              const term = options?.processTerm ? options.processTerm(word) : word.toLowerCase()
              if (term == null) return false
              if (terms.has(term)) return true
              // Compounds ending in a matched term: "Ofenkürbis" for "kuerbis"
              for (const t of terms) if (t.length >= 4 && term.endsWith(t)) return true
              return false
            },
            done: r
          })`,
        ],
        ["const file = pathToFile(id.slice(0, id.indexOf('#')))", "const file = pathToFile(id.split('#')[0])"],
        ["const mapId = id.slice(0, id.indexOf('#'))", "const mapId = id.split('#')[0]"],
        ['        app.unmount()', "        div.querySelector('h1')?.remove()\n        map!.set('', div.innerHTML)\n        app.unmount()"],
        ["const text = map?.get(anchor) ?? ''", "const text = map?.get(anchor ?? '') ?? ''"],
    ]
    return {
        name: 'patch-search-box',
        enforce: 'pre' as const,
        transform(code: string, id: string) {
            if (!id.endsWith('VPLocalSearchBox.vue')) return
            for (const [original, patched] of patches) {
                if (!code.includes(original)) {
                    throw new Error(`patch-search-box: VPLocalSearchBox.vue changed, update the patch in search.ts: ${original}`)
                }
                code = code.replace(original, patched)
            }
            return code
        },
    }
}
