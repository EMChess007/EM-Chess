import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import WebView from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import { logDiagnostic } from '../logic/diagnosticLog';
import type { BotWebViewClient, BotWebViewClientDeps } from './botWebViewClient';
import { createBridgeSupervisor } from './bridgeSupervisor';

export interface BotBridgeHandle<Job, Reply> {
  /** Runs one bot search in the WebView. Rejects when the WebView is unavailable, restarted or too slow: the caller then runs the in-app JS runner. */
  request: (job: Job) => Promise<Reply>;
}

export interface BotBridgeConfig<Job, Reply> {
  /** In the log lines: "Capablanca bot". */
  readonly name: string;
  readonly buildHtml: () => string;
  readonly createClient: (deps: BotWebViewClientDeps) => BotWebViewClient<Job, Reply>;
}

/**
 * A bot's search in a hidden WebView (its JS engine has a JIT; Hermes on the phone has none), modelled on StockfishBridge: ONE instance per bot game screen, reused for every move,
 * remounted once by bridgeSupervisor when the renderer dies, fails to load or a request times out (botWebViewClient.ts). Command #80 made it for Capablanca; command #90 turned it into this
 * factory so that the multi-seat bot uses the same code. The web twin is createBotBridge.web.tsx.
 */
export function createBotBridge<Job, Reply>(config: BotBridgeConfig<Job, Reply>) {
  const { name } = config;
  return forwardRef<BotBridgeHandle<Job, Reply>, object>(function BotBridge(_props, ref) {
    const webviewRef = useRef<WebView<object>>(null);
    const [generation, setGeneration] = useState(0);
    const html = useMemo(() => config.buildHtml(), []);
    const clientRef = useRef<BotWebViewClient<Job, Reply> | null>(null);
    const supervisorRef = useRef<ReturnType<typeof createBridgeSupervisor> | null>(null);
    if (clientRef.current === null) {
      const supervisor = createBridgeSupervisor({
        remount: () => setGeneration((g) => g + 1),
        emit: (line) => clientRef.current?.onLine(line),
        log: logDiagnostic,
      });
      supervisorRef.current = supervisor;
      clientRef.current = config.createClient({
        post: (text) => webviewRef.current?.postMessage(text),
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
        onTimeout: (reason) => supervisor.fail(`${name}: ${reason}`),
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
          onRenderProcessGone={(e) => fail(`${name} WebView render process gone (didCrash=${e.nativeEvent.didCrash})`)}
          onContentProcessDidTerminate={() => fail(`${name} WebView content process terminated`)}
          onError={(e) => fail(`${name} WebView load error ${e.nativeEvent.code}: ${e.nativeEvent.description}`)}
          javaScriptEnabled
          domStorageEnabled={false}
        />
      </View>
    );
  });
}

const styles = StyleSheet.create({
  // Out of the layout's flow: the screens' regions are computed from the window and must not move by a pixel.
  hidden: { position: 'absolute', left: 0, top: 0, width: 1, height: 1, opacity: 0 },
});
