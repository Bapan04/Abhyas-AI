/**
 * The Abhyas AI mark: the Devanagari letter अ ("a"), the first letter of
 * अभ्यास (abhyas, "practice"), on a saffron tile.
 *
 * The letter is a fixed outline, not text, so it looks the same on devices
 * without a Devanagari font. Outline source: Noto Sans Devanagari SemiBold,
 * SIL Open Font License 1.1.
 *
 * Decorative: the product name is always written next to it.
 */
const LETTER_A =
  "M51.79 21.70L47.03 21.70L47.03 47.50L41.25 47.50L41.25 34.40Q41 34.45 40.76 34.50Q39.19 34.80 37.57 34.80Q36.59 34.80 35.56 34.65Q35.85 35.68 35.85 36.81Q35.85 40.58 33.37 42.72Q30.90 44.85 26.83 44.85Q23.69 44.85 21.16 43.55Q18.63 42.25 16.48 39.21Q14.32 36.17 12.21 30.87L16.87 28.71Q18.98 34.40 21.14 37.20Q23.29 40 26.19 40Q28.10 40 29.23 39.01Q30.36 38.03 30.36 36.17Q30.36 34.35 29.03 32.88Q28.54 32.34 27.95 31.85Q25.94 32.39 23.39 32.59L22.51 28.12Q25.30 27.83 26.80 27.32Q28.30 26.80 28.89 26.02Q29.47 25.23 29.47 24.15Q29.47 22.78 28.57 22.04Q27.66 21.31 25.99 21.31Q24.47 21.31 22.95 21.75Q21.43 22.19 19.91 23.07L18.29 18.56Q20.06 17.58 22.14 17.04Q24.23 16.50 26.58 16.50Q29.57 16.50 31.46 17.51Q33.35 18.51 34.21 20.20Q35.07 21.90 35.07 23.96Q35.07 27.59 32.32 29.79Q32.32 29.79 32.32 29.84Q33.01 29.99 33.79 30.04Q35.07 30.23 36.39 30.23Q38.20 30.23 40.02 29.84Q40.61 29.74 41.25 29.55L41.25 21.70L38.01 21.70L38.01 16.99L51.79 16.99";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" className={className}>
      <rect width="64" height="64" rx="14" fill="#ea580c" />
      <path fill="#fff" d={LETTER_A} />
    </svg>
  );
}
