const STEAM64_BASE = 76561197960265728n;

/** Разбирает Steam-профиль, ссылки OpenDota/Dotabuff/Stratz, Steam64, Friend ID, [U:1:x] */
export function parseAccountId(input: string): number | { vanity: string } | null {
  const s = input.trim();
  if (!s) return null;
  let m = /\[U:1:(\d+)\]/i.exec(s);
  if (m) return Number(m[1]);
  m = /steamcommunity\.com\/profiles\/(\d{17})/i.exec(s);
  if (m) return Number(BigInt(m[1]) - STEAM64_BASE);
  m = /steamcommunity\.com\/id\/([^/?#]+)/i.exec(s);
  if (m) return { vanity: m[1] };
  m = /(?:opendota\.com|dotabuff\.com|stratz\.com)\/(?:players|player)\/(\d+)/i.exec(s);
  if (m) return Number(m[1]);
  m = /^(\d+)$/.exec(s);
  if (m) {
    const n = BigInt(m[1]);
    if (n > STEAM64_BASE) return Number(n - STEAM64_BASE);
    if (n < 2n ** 32n) return Number(n);
  }
  return null;
}

export function steam64(accountId: number): string {
  return (BigInt(accountId) + STEAM64_BASE).toString();
}
