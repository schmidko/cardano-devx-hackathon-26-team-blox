'use client';

import { InfoCircleOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';
import type { ReactNode } from 'react';

/**
 * A form label with an info icon: the short label stays scannable, the
 * explanation lives in the tooltip. Focusable, so it also opens on keyboard.
 */
export function FieldLabel({ children, hint }: { children: ReactNode; hint: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      {children}
      <Tooltip title={hint}>
        <InfoCircleOutlined
          tabIndex={0}
          role="img"
          aria-label={hint}
          style={{ color: 'var(--text-muted)', fontSize: 12, cursor: 'help' }}
        />
      </Tooltip>
    </span>
  );
}
