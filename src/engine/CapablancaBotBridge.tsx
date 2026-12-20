import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import WebView from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import { logDiagnostic } from '../logic/diagnosticLog';
import type { CapablancaBotReply } from '../logic/capablancaBotProtocol';
import { createBridgeSupervisor } from './bridgeSupervisor';
import { createCapablancaBotClient, type CapablancaBotClient, type CapablancaBotJob } from './capablancaBotClient';
import { buildCapablancaBotHtml } from './capablancaBotHtml';

export interface CapablancaBotBridgeHandle {
  /** Runs one bot search in the WebView. Rejects when the WebView is unavailable, restarted or too slow: the caller then runs the in-app JS runner. */
  request: (job: CapablancaBotJob) => Promise<CapablancaBotReply>;
}

/**
 * Command #80: the Capablanca bot's search in a hidden WebView (its JS engine has a JIT; Hermes on the phone has none), modelled on StockfishBridge: ONE instance per
 * bot game screen, reused for every move, remounted once by bridgeSupervisor when the renderer dies, fails to load or a request times out (capablancaBotClient.ts).
 */
const CapablancaBotBridge = forwardRef<CapablancaBotBridgeHandle, object>(function CapablancaBotBridge(_props, ref) {
  const webviewRef = useRef<WebView<object>>(null);
  const [generation, setGeneration] = useState(0);
  const html = useMemo(() => buildCapablancaBotHtml(), []);
  const clientRef = useRef<CapablancaBotClient | null>(null);
  const supervisorRef = useRef<ReturnType<typeof createBridgeSupervisor> | null>(null);
  if (clientRef.current === null) {
    const supervisor = createBridgeSupervisor({
      remount: () => setGeneration((g) => g + 1),
      emit: (line) => clientRef.current?.onLine(line),
      log: logDiagnostic,
    });
    supervisorRef.current = supervisor;
    clientRef.current = createCapablancaBotClient({
      post: (text) => webviewRef.current?.postMessage(text),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      onTimeout: (reason) => supervisor.fail(`Capablanca bot: ${reason}`),
    });
  }
  const client = clientRef.current;
  const fail = (reason: string) => supervisorRef.current?.fail(reason);

  useImperativeHandle(ref, () => ({ request: (job) => client.request(job) }), [client]);

  const handleMessage = (event: WebViewMessageEvent) => client.onLine(event.nativeEvent.data);

  return (
    <View style={styles.hidden} pointerEvents="none">
      <WebView<object>
        key={generation}
        ref={webviewRef}
        originWhitelist={['*']}
        source={{ html }}
        onMessage={handleMessage}
        onRenderProcessGone={(e) => fail(`Capablanca bot WebView render process gone (didCrash=${e.nativeEvent.didCrash})`)}
        onContentProcessDidTerminate={() => fail('Capablanca bot WebView content process terminated')}
        onError={(e) => fail(`Capablanca bot WebView load error ${e.nativeEvent.code}: ${e.nativeEvent.description}`)}
        javaScriptEnabled
        domStorageEnabled={false}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  // Out of the layout's flow: the screens' regions are computed from the window (capablancaLandscapeLayout) and must not move by a pixel.
  hidden: { position: 'absolute', left: 0, top: 0, width: 1, height: 1, opacity: 0 },
});

export default CapablancaBotBridge;
