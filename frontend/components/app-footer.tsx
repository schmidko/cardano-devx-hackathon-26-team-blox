/**
 * Site footer. Deliberately plain HTML — no Ant Design, no client boundary — so
 * the independence disclaimer renders in the server shell and in the static
 * `/_not-found` page without any client JS.
 *
 * The domain is the one canonical, human-verifiable address of this deployment:
 * it belongs in the footer so any screenshot of the app carries it.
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
        <strong style={{ color: 'var(--text)' }}>AdaVaults</strong> · open source, runs on Cardano ·{' '}
        <a
          href="https://adavaults.com"
          style={{ color: 'var(--text-muted)', textDecoration: 'underline', textUnderlineOffset: 2 }}
        >
          adavaults.com
        </a>
      </span>

      <span>
        AdaVaults is an independent community project. It is not affiliated with, sponsored or
        endorsed by the Cardano Foundation. “ADA” refers to the Cardano native asset.
      </span>
    </footer>
  );
}
