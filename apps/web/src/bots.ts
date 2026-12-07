// Trading bots the team runs on testnet get a first name so the feed reads naturally;
// the app still marks them as bots so their trades are never taken for outside customers.
const NAMES = ["Maya", "Theo", "Priya", "Jonas", "Lena", "Omar", "Hana", "Felix"];

export function botName(id: string, bots: string[]): string | null {
  const i = bots.indexOf(id);
  return i < 0 ? null : NAMES[i % NAMES.length]!;
}
