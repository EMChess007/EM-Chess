import { CAPABLANCA_BOT_BUNDLE_SOURCE } from './generated/capablancaBotBundle';
import { CAPABLANCA_BOT_ERROR_PREFIX, CAPABLANCA_BOT_READY_LINE } from './capablancaBotClient';

/**
 * Command #80: the page the hidden Capablanca bot WebView loads (CapablancaBotBridge.tsx). Everything inline (no network, no file access), like stockfishHtml.ts.
 * The bundle (generated, capablancaBotBundle.ts) sets `__emCapablancaBot`; this page posts CAPABLANCA_BOT_READY_LINE, then answers each request text with
 * `handleCapablancaBotMessage(text, performance.now)` - synchronously: the search runs on the WebView's own thread (with a JIT), never on the app's JS thread.
 * React Native's WebView delivers a message on `document` (Android) or `window` (iOS); the same text twice in a row is one request (ids never repeat).
 */
export function buildCapablancaBotHtml(bundleSource: string = CAPABLANCA_BOT_BUNDLE_SOURCE): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body>
<script>
${bundleSource}
</script>
<script>
(function () {
  function post(line) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) window.ReactNativeWebView.postMessage(line);
    else if (window.parent && window.parent !== window) window.parent.postMessage(line, '*');
  }
  var now = (window.performance && window.performance.now) ? function () { return window.performance.now(); } : function () { return Date.now(); };
  var bot = window.__emCapablancaBot;
  if (!bot || typeof bot.handleCapablancaBotMessage !== 'function') {
    post(${JSON.stringify(CAPABLANCA_BOT_ERROR_PREFIX)} + ' the bot bundle did not load');
    return;
  }
  var last = null;
  function handle(data) {
    if (typeof data !== 'string' || data === last) return;
    last = data;
    try {
      var out = bot.handleCapablancaBotMessage(data, now);
      if (out !== null) post(out);
    } catch (err) {
      post(${JSON.stringify(CAPABLANCA_BOT_ERROR_PREFIX)} + ' ' + (err && err.message ? err.message : String(err)));
    }
  }
  document.addEventListener('message', function (e) { handle(e.data); });
  window.addEventListener('message', function (e) { handle(e.data); });
  post(${JSON.stringify(CAPABLANCA_BOT_READY_LINE)});
})();
</script>
</body>
</html>`;
}
