import { forwardRef, useImperativeHandle } from 'react';
import type { CapablancaBotBridgeHandle } from './CapablancaBotBridge';

/**
 * Web build (command #80): no WebView. The browser's JS engine already has a JIT, and an iframe would share the page's main thread, so the Capablanca bot keeps
 * running in the app's own sliced JS runner there: every request is rejected at once and the screen falls back (logged as `runner js`).
 */
const CapablancaBotBridge = forwardRef<CapablancaBotBridgeHandle, object>(function CapablancaBotBridge(_props, ref) {
  useImperativeHandle(ref, () => ({ request: () => Promise.reject(new Error('no WebView on the web build')) }), []);
  return null;
});

export default CapablancaBotBridge;
