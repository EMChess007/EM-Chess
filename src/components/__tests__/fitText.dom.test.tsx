import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FitText, { FitButton } from '../FitText';

/**
 * No word breaks inside itself (command #91), rendered. jsdom lays nothing out, so the measures are handed to the component's own `onLayout`s: the ruler (each word twice, one word a line) says how
 * wide the widest word is, the room how wide the label may be. The real layout is judged by the device matrix's `split` rule.
 */
const layout = vi.hoisted(() => ({ ruler: 0, room: 0 }));
vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-native')>();
  const { createElement, useEffect } = await import('react');
  const measured = (Component: unknown, widthOf: (props: { children?: unknown }) => number) =>
    function Measured(props: { children?: unknown; onLayout?: (event: unknown) => void }) {
      const { onLayout, ...rest } = props;
      const width = widthOf(props);
      useEffect(() => onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } } }), [width]); // eslint-disable-line
      return createElement(Component as string, rest);
    };
  return { ...actual, View: measured(actual.View, () => layout.room), Text: measured(actual.Text, () => layout.ruler) };
});
afterEach(cleanup);

/** The label as it is seen: not the ruler's copy. */
const sizeOf = (label: string) => screen.getByText(label).style.fontSize;

describe('FitText', () => {
  it('leaves a label alone whose widest word fits', () => {
    Object.assign(layout, { ruler: 150, room: 80 }); // the widest word: 76
    render(<FitText style={{ fontSize: 20 }}>King of the Hill</FitText>);
    expect(sizeOf('King of the Hill')).toBe('20px');
  });

  it('makes the whole label smaller for a word that is too wide, down to the floor', () => {
    Object.assign(layout, { ruler: 198, room: 90 }); // the widest word: 100
    render(<FitText style={{ fontSize: 20 }}>Three-Check</FitText>);
    expect(sizeOf('Three-Check')).toBe('18px');
    cleanup();
    Object.assign(layout, { ruler: 398, room: 90 });
    render(<FitText style={{ fontSize: 20 }}>Three-Check</FitText>);
    expect(sizeOf('Three-Check')).toBe('16px');
  });

  it('the ruler is not read aloud', () => {
    render(<FitText style={{ fontSize: 20 }}>Atomic</FitText>);
    expect(screen.getByText('AtomicAtomic').closest('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('FitButton', () => {
  it('tells its row the narrowest it may be: its widest word at the smallest size, plus its padding', () => {
    Object.assign(layout, { ruler: 198, room: 200 });
    render(<FitButton testID="button" label="Tournaments" onPress={() => undefined} style={{ paddingHorizontal: 6 }} textStyle={{ fontSize: 16 }} />);
    expect(screen.getByTestId('button').style.minWidth).toBe('92px');
    expect(sizeOf('Tournaments')).toBe('16px');
  });

  it('keeps a wider minimum of its own', () => {
    Object.assign(layout, { ruler: 98, room: 200 });
    render(<FitButton testID="button" label="Local" onPress={() => undefined} style={{ paddingHorizontal: 6, minWidth: 96 }} textStyle={{ fontSize: 16 }} />);
    expect(screen.getByTestId('button').style.minWidth).toBe('96px');
  });
});
