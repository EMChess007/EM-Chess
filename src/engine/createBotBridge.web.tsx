import { forwardRef, useImperativeHandle } from 'react';
import type { BotBridgeConfig, BotBridgeHandle } from './createBotBridge';

/**
 * Web build (commands #80, #90): no WebView. The browser's JS engine already has a JIT, and an iframe would share the page's main thread, so a bot keeps running in the app's own sliced
 * JS runner there: every request is rejected at once and the screen falls back (logged as `runner js`).
 */
export function createBotBridge<Job, Reply>(_config: BotBridgeConfig<Job, Reply>) {
  return forwardRef<BotBridgeHandle<Job, Reply>, object>(function BotBridge(_props, ref) {
    useImperativeHandle(ref, () => ({ request: () => Promise.reject(new Error('no WebView on the web build')) }), []);
    return null;
  });
}
