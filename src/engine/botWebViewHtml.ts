/**
 * The page a hidden bot WebView loads (createBotBridge.tsx), the same for every bot (commands #80, #90). Everything inline (no network, no file access), like stockfishHtml.ts.
 * The bundle (generated: scripts/lib/botBundle.mjs) sets `globalName`; this page posts the ready line, then answers each request text with the bundle's `handler(text, now)` -
 * synchronously: the search runs on the WebView's own thread (with a JIT), never on the app's JS thread.
 * React Native's WebView delivers a message on `document` (Android) or `window` (iOS); the same text twice in a row is one request (ids never repeat).
 */
export interface BotPage {
  readonly bundleSource: string;
  /** The global the bundle sets, and the name of its function that answers one text with one text (or null). */
  readonly globalName: string;
  readonly handler: string;
  readonly readyLine: string;
  readonly errorPrefix: string;
}

export function buildBotHtml(page: BotPage): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body>
<script>
${page.bundleSource}
</script>
<script>
(function () {
  function post(line) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) window.ReactNativeWebView.postMessage(line);
    else if (window.parent && window.parent !== window) window.parent.postMessage(line, '*');
  }
  var now = (window.performance && window.performance.now) ? function () { return window.performance.now(); } : function () { return Date.now(); };
  var bot = window.${page.globalName};
  if (!bot || typeof bot.${page.handler} !== 'function') {
    post(${JSON.stringify(page.errorPrefix)} + ' the bot bundle did not load');
    return;
  }
  var last = null;
  function handle(data) {
    if (typeof data !== 'string' || data === last) return;
    last = data;
    try {
      var out = bot.${page.handler}(data, now);
      if (out !== null) post(out);
    } catch (err) {
      post(${JSON.stringify(page.errorPrefix)} + ' ' + (err && err.message ? err.message : String(err)));
    }
  }
  document.addEventListener('message', function (e) { handle(e.data); });
  window.addEventListener('message', function (e) { handle(e.data); });
  post(${JSON.stringify(page.readyLine)});
})();
</script>
</body>
</html>`;
}
