// ============================================================
// Multi-word client search across the SPLIT name/last_name
// columns. "monica diaz" must match name="MONICA" +
// last_name="DIAZ" — in either order ("diaz monica") — which a
// single `name.ilike.%monica diaz%` can never do because no
// single column holds the joined full name.
//
// Returns PostgREST `.or()` parts the caller joins with ","
// and extends (identification / phone / email). Safe to call
// with any raw user input: characters that would break the
// or/and syntax ( , ( ) * % _ ) are stripped first.
// ============================================================

export function contactSearchParts(term: string): string[] {
  const clean = term
    .replace(/[(),*%_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return [];

  const words = clean.split(" ");
  const parts = new Set<string>();
  const full = `%${clean}%`;
  parts.add(`name.ilike.${full}`);
  parts.add(`last_name.ilike.${full}`);

  if (words.length >= 2) {
    const head = words.slice(0, -1).join(" ");
    const tail = words.slice(1).join(" ");
    const first = words[0];
    const last = words[words.length - 1];
    // Given name(s) in `name` + surname(s) in `last_name`, both
    // orders — covers "maria paos", "paos maria" and full 3-word
    // names against the two-column split.
    parts.add(`and(name.ilike.%${head}%,last_name.ilike.%${tail}%)`);
    parts.add(`and(name.ilike.%${tail}%,last_name.ilike.%${head}%)`);
    parts.add(`and(name.ilike.%${first}%,last_name.ilike.%${last}%)`);
    parts.add(`and(name.ilike.%${last}%,last_name.ilike.%${first}%)`);
  }

  return [...parts];
}
