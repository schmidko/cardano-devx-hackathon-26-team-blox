'use client';

import { Segmented } from 'antd';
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
    return <Segmented size="small" options={['System', 'Light', 'Dark']} disabled />;
  }

  return (
    <Segmented<Choice>
      size="small"
      value={(theme ?? 'system') as Choice}
      onChange={(value) => setTheme(value)}
      options={[
        // Showing what "System" resolved to avoids the "system and dark look
        // identical" confusion — they are identical whenever the OS is dark.
        {
          // The resolved theme is a hint, not a control: hide it before the
          // header runs out of room.
          label: (
            <span>
              System
              {resolvedTheme ? <span className="theme-hint"> · {resolvedTheme}</span> : null}
            </span>
          ),
          value: 'system',
        },
        { label: 'Light', value: 'light' },
        { label: 'Dark', value: 'dark' },
      ]}
      aria-label={`Colour theme (currently ${resolvedTheme ?? 'system'})`}
    />
  );
}
