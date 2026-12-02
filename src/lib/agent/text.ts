/** Small text utilities shared by the heuristic policy and the loop. */

const STOPWORDS = new Set(
  `a an the of on in at to for from by with about as into over and or but if then than so
   is are was were be been being am do does did has have had will would can could should may might
   it its this that these those there here i me my we our you your he she they them his her their
   what which who whom whose when where why how
   find look get show tell give say says said see check search lookup fetch read answer know
   according please page site website web using use via up out
   year date many much number`
    .split(/\s+/)
    .filter(Boolean),
);

export function normaliseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Lower-case, strip diacritics and punctuation; used for containment checks. */
export function normaliseForMatch(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** A deliberately tiny stemmer: enough to match completed/completion, default/defaults. */
export function stem(word: string): string {
  let w = word;
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  for (const suffix of ["ation", "ion", "ing", "ed"]) {
    if (w.length - suffix.length >= 4 && w.endsWith(suffix)) {
      w = w.slice(0, -suffix.length);
      break;
    }
  }
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

export function rawTokens(text: string): string[] {
  return normaliseForMatch(text).split(" ").filter(Boolean);
}

/** Stemmed content tokens with stopwords removed. */
export function contentTokens(text: string): string[] {
  return rawTokens(text)
    .filter((t) => !STOPWORDS.has(t) && (t.length > 1 || /\d/.test(t)))
    .map(stem);
}

export function isStopword(word: string): boolean {
  return STOPWORDS.has(word.toLowerCase());
}

export interface Sentence {
  text: string;
  /** The sentence before it in the same paragraph, if any. */
  previous?: string;
}

/** Split page text into sentences, keeping paragraph-local context. */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  for (const rawBlock of text.split(/\n+/)) {
    const block = normaliseWhitespace(rawBlock);
    if (!block) continue;
    // A sentence may end with footnote markers such as "[20]" before the space.
    const parts = block.split(/(?<=[.!?](?:\[[^\]\s]{1,6}\])*)\s+(?=[A-Z0-9"'“(])/);
    let previous: string | undefined;
    for (const part of parts) {
      const sentence = part.trim();
      if (!sentence) continue;
      out.push({ text: sentence, previous });
      previous = sentence;
    }
  }
  return out;
}

/** True when `quote` appears in `text`, ignoring whitespace differences. */
export function containsQuote(text: string, quote: string): boolean {
  const q = normaliseWhitespace(quote);
  if (!q) return false;
  return normaliseWhitespace(text).includes(q);
}

export function stripHash(url: string): string {
  const i = url.indexOf("#");
  const base = i === -1 ? url : url.slice(0, i);
  return base.replace(/\/$/, "");
}
