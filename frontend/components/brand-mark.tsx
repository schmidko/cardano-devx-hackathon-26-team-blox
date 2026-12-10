/**
 * Brand mark. Kept as its own component because the surrounding `Layout.Header`
 * sets a 64px line-height, which pushed the letter out of its 32px square — any
 * inline text here needs an explicit `lineHeight: 1` and its own centring.
 */
export function BrandMark({ size = 32, letter = 'A' }: { size?: number; letter?: string }) {
  return (
    <span
      aria-hidden
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flex: '0 0 auto',
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        backgroundImage: 'var(--brand-gradient)',
        color: '#ffffff',
        fontSize: Math.round(size * 0.5),
        fontWeight: 800,
        lineHeight: 1,
        letterSpacing: '-0.02em',
        boxShadow: '0 2px 10px rgba(20, 184, 166, 0.25)',
      }}
    >
      {letter}
    </span>
  );
}
