// Ink is the original RGB distance from the bare host panel. An empty
// replacement scores 1 even for a few dim flakes in a megapixel frame.
export function failures(row) {
  const issues = [];
  const limit = row.view === "strip" && row.scale === 3 ? 1 : 4;
  if (!(row.mae <= limit)) issues.push("mean error");
  if (row.baseline !== undefined && !(row.baseline <= 4))
    issues.push("archived capture");
  // Particle-only panels have very little signal and subpixel raster noise.
  const relativeLimit =
    row.ink < 0.1 ? 0.85 : row.view === "strip" ? 0.15 : 0.35;
  if (!(row.rel <= relativeLimit)) issues.push("visible ink");
  if (row.seam && row.seam.pack.rows > row.seam.original.rows + 12)
    issues.push("glow seam");
  for (const edge of ["top", "left"]) {
    if (!row[edge]) continue;
    const { original, pack } = row[edge];
    if (original < 12) throw Error(`No reference illumination on ${edge} edge`);
    if (Math.abs(original - pack) > Math.max(8, original * 0.3))
      issues.push(`${edge} edge light`);
  }
  for (const piece of ["lamp", "village"]) {
    if (!row[piece]) continue;
    if (!row[piece].ink) throw Error(`Missing Home reference ${piece}`);
    if (!(row[piece].rel <= 0.35)) issues.push(`Home ${piece} sizing`);
  }
  // The light moon averages only a few channel levels in this crop. Use
  // relative error with a one-level noise floor when the sky is empty.
  if (row.moon && !(row.moon.mae <= Math.max(1, 0.35 * row.moon.ink)))
    issues.push("corner moon");
  if (row.particles.extra || row.particles.missing)
    issues.push("particle density");
  if (!(row.particles.maxDistance <= 1)) issues.push("particle trajectory");
  return issues;
}
