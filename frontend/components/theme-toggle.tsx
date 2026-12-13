'use client';

import { DesktopOutlined, MoonOutlined, SunOutlined } from '@ant-design/icons';
import { Segmented, Tooltip } from 'antd';
import { useTheme } from 'next-themes';
import { useEffect, useState } from 'react';

type Choice = 'system' | 'light' | 'dark';

/**
 * Light / dark / system switch. Renders a stable placeholder until mounted so
 * the server markup and the client never disagree about the selected segment.
 */
export function ThemeToggle() {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  if (!mounted) {
    return <Segmented size="small" options={[{ value: 'system', label: <DesktopOutlined /> }]} disabled />;
  }

  return (
    <Segmented<Choice>
      size="small"
      value={(theme ?? 'system') as Choice}
      onChange={(value) => setTheme(value)}
      // Icons, not words: three text segments cost ~150px of header the brand
      // and the wallet need more. The label lives in the tooltip and the
      // accessible name.
      options={[
        {
          value: 'system',
          label: (
            <Tooltip title={`System${resolvedTheme ? ` · ${resolvedTheme}` : ''}`}>
              <DesktopOutlined aria-label="Follow the system theme" />
            </Tooltip>
          ),
        },
        {
          value: 'light',
          label: (
            <Tooltip title="Light">
              <SunOutlined aria-label="Light theme" />
            </Tooltip>
          ),
        },
        {
          value: 'dark',
          label: (
            <Tooltip title="Dark">
              <MoonOutlined aria-label="Dark theme" />
            </Tooltip>
          ),
        },
      ]}
      aria-label={`Colour theme (currently ${theme ?? 'system'}, showing ${resolvedTheme ?? 'system'})`}
    />
  );
}
