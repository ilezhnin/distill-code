// Inspect raw names before JSON.parse can collapse equal spellings. Leave
// separators, literals and the single-value grammar to the native parser.
export function parseJson(bytes, maxDepth = 48) {
  const source = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes);
  const stack = [];
  const tokens = /"(?:[^"\\]|\\.)*"|[{}[\]]|"/g;
  for (const { 0: token, index } of source.matchAll(tokens)) {
    if (token === "{" || token === "[") {
      if (stack.length >= maxDepth) throw new SyntaxError("Too deeply nested");
      stack.push(token === "{" ? new Set() : null);
    } else if (token === "}" || token === "]") {
      stack.pop();
    } else {
      const value = JSON.parse(token);
      if (!value.isWellFormed()) throw new SyntaxError("Invalid Unicode");
      let next = index + token.length;
      while (next < source.length && /[ \r\n\t]/.test(source[next])) next++;
      if (source[next] === ":") {
        const names = stack.at(-1);
        if (!names || names.has(value))
          throw new SyntaxError("Duplicate or misplaced name");
        names.add(value);
      }
    }
  }
  return JSON.parse(source, (_, value) => {
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new SyntaxError("Nonfinite number");
    }
    return value;
  });
}
