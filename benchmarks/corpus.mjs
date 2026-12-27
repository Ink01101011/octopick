// The synthetic data of the benchmarks. corpus.py makes the same values: change both together.

/** Document `i` at revision `rev`. A later revision has another filler word and one more term. */
export function document(i, size, rev = 0) {
  const terms = [
    ['common', 1], [`half${i % 2}`, 1 + i % 3], [`mid${i % 20}`, 1 + i % 2], [`rare${i % Math.min(size, 1000)}`, 1],
    [`w${(i + rev) % 977}`, 1], [`v${i % 389}`, 3],
  ];
  if (rev > 0) terms.push([`rev${rev % 7}`, 1]);
  const refs = [`file${i % 200}`];
  if (i % 10 === 0) refs.push('hub');
  return { id: `id${i}`, terms, refs };
}

/** xorshift32: the same numbers in both runtimes. */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
}

/** Parts of one row each: every `step`th row from `from`. */
function every(rows, from, step) {
  const run = [];
  for (let i = from; i < rows; i += step) run.push(i, 1, 1 + i % 3);
  return run;
}

function share(rows, part, next) {
  const run = [];
  for (let i = 0; i < rows; i++) if (next() < part) run.push(i, 1, 1 + Math.floor(next() * 3));
  return run;
}

/** 20 posting runs over `rows` rows, one list for each kind of query. */
export function shapes(rows) {
  const terms = make => Array.from({ length: 20 }, (_, g) => make(g));
  const next = random(12345);
  return {
    'projection 4% of rows': terms(g => every(rows, g * 7, 500)),
    'projection 20% of rows': terms(g => every(rows, g * 3, 100)),
    'projection broad, 20 terms of 5%': terms(() => share(rows, 0.05, next)),
    'projection broad, one run': terms(g => g < 19 ? every(rows, g * 3, 100) : [0, rows, 1]),
    'projection miss': terms(() => []),
  };
}

/** `count` words as a text has them: few words are very frequent, half of the 16,384 are rare. */
function words(count, next) {
  return Array.from({ length: count }, () => {
    const level = 2 ** Math.floor(next() * 14);
    return `z${level + Math.floor(next() * level)}`;
  });
}

/** `rows` documents of 60 words, and a query of 300 terms from a text of the same kind. */
export function texts(rows) {
  const next = random(6789);
  const documents = Array.from({ length: rows }, (_, i) => {
    const counts = new Map();
    for (const word of words(60, next)) counts.set(word, (counts.get(word) ?? 0) + 1);
    return { id: `id${i}`, terms: [...counts], refs: [] };
  });
  return { documents, query: [...new Set(words(1000, next))].slice(0, 300) };
}

export const lengths = rows => Array.from({ length: rows }, (_, i) => 5 + i * 7 % 23);
