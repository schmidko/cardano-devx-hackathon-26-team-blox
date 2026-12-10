/**
 * Site footer. Deliberately plain HTML — no Ant Design, no client boundary — so
 * the independence disclaimer renders in the server shell and in the static
 * `/_not-found` page without any client JS.
 *
 * The public domain is intentionally not mentioned yet: the project ships first,
 * the domain is announced later.
 */
export function AppFooter() {
  return (
    <footer
      style={{
        maxWidth: 1120,
        margin: '0 auto',
        padding: '24px 24px 40px',
        borderTop: '1px solid var(--border)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        color: 'var(--text-muted)',
        fontSize: 12,
        lineHeight: 1.5,
      }}
    >
      <span>
        <strong style={{ color: 'var(--text)' }}>AdaVaults</strong> · open source, runs on Cardano
      </span>

      <span>
        AdaVaults is an independent community project. It is not affiliated with, sponsored or
        endorsed by the Cardano Foundation. “ADA” refers to the Cardano native asset.
      </span>
    </footer>
  );
}
