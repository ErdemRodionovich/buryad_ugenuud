import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import * as Clipboard from 'expo-clipboard'
import * as Notifications from 'expo-notifications'
import { reloadAppAsync } from 'expo-modules-core'
import { WebView } from 'react-native-webview'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import PearRuntime from 'pear-mobile'
import FramedStream from 'framed-stream'
import b4a from 'b4a'
import workerBundle from './worker.bundle.js'
import packageJson from '../../package.json'
import { createMobileBridgeScript } from './mobile-bridge'
import { burlangTranslate, gTranslate, yTranslate } from './translations'
import { isAllowedWebViewUrl, webViewOriginWhitelist, webViewSource } from './web-app'

const workerSpecifier = '/workers/main.js'
// Android app-code updates are restricted to Google Play releases.
const appName = packageJson.productName ?? packageJson.name
const isDebugBuild = globalThis.__DEV__ === true
const bridgeScript = createMobileBridgeScript(packageJson.version, isDebugBuild)
let nativeNotificationQueue = Promise.resolve()

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true
  })
})

function showNativeNotification(notification) {
  const result = nativeNotificationQueue.then(async () => {
    const { title, body } = notification ?? {}
    if (typeof title !== 'string' || typeof body !== 'string' || !title || !body) {
      throw new Error('A notification title and body are required')
    }

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('activity', {
        name: 'Buryad Ugenuud',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#1d4a3b'
      })
    }

    let permissions = await Notifications.getPermissionsAsync()
    if (permissions.status !== 'granted' && permissions.canAskAgain) {
      permissions = await Notifications.requestPermissionsAsync()
    }
    if (permissions.status !== 'granted') return false

    await Notifications.scheduleNotificationAsync({
      content: {
        title: title.slice(0, 100),
        body: body.slice(0, 500),
        sound: 'default',
        channelId: Platform.OS === 'android' ? 'activity' : undefined
      },
      trigger: null
    })
    return true
  })
  nativeNotificationQueue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

function debugLog(scope, message, details) {
  if (isDebugBuild) {
    console.log(
      `[Buryad${Platform.OS === 'ios' ? 'iOS' : 'Android'}:${scope}] ${message}`,
      details ?? ''
    )
  }
}

function debugError(scope, message, details) {
  if (isDebugBuild) {
    console.error(
      `[Buryad${Platform.OS === 'ios' ? 'iOS' : 'Android'}:${scope}] ${message}`,
      details ?? ''
    )
  }
}

function AppContent() {
  const webViewRef = useRef(null)
  const pipeRef = useRef(null)
  const [startupError, setStartupError] = useState('')

  const sendToWebView = useCallback((message) => {
    const serialized = JSON.stringify(message)
    if (!webViewRef.current && isDebugBuild) {
      debugError('bridge', 'Cannot send a message before the WebView is mounted', {
        method: message.method ?? message.event
      })
      return
    }
    webViewRef.current?.injectJavaScript(`window.__mobileBridgeReceive(${serialized}); true;`)
  }, [])

  const startWorker = useCallback(() => {
    if (pipeRef.current) {
      debugLog('worker', 'Start requested while worker is already running')
      return
    }
    debugLog('worker', 'Starting Pear worker', { specifier: workerSpecifier })
    setStartupError('')

    const ipc = PearRuntime.run('/worker.bundle', workerBundle, [
      'false',
      packageJson.version,
      packageJson.upgrade,
      appName
    ])
    const pipe = new FramedStream(ipc)
    pipeRef.current = pipe

    debugLog('worker', 'Pear worker process started')
    pipe.on('data', (data) => {
      debugLog('worker', 'Received worker IPC data', { bytes: data.byteLength })
      sendToWebView({
        event: 'worker-ipc',
        specifier: workerSpecifier,
        data: b4a.toString(data)
      })
    })
    pipe.on('error', (error) => {
      const message = error instanceof Error ? error.message : String(error)
      debugError('worker', 'Worker IPC stream failed', message)
      sendToWebView({
        event: 'worker-stderr',
        specifier: workerSpecifier,
        data: message
      })
      setStartupError(message)
    })
    pipe.on('end', () => {
      debugLog('worker', 'Worker IPC stream ended')
      pipeRef.current = null
      sendToWebView({ event: 'worker-exit', specifier: workerSpecifier, data: 0 })
    })
  }, [sendToWebView])

  const restartApp = useCallback(async () => {
    pipeRef.current?.destroy()
    pipeRef.current = null
    await reloadAppAsync('Device data reset')
  }, [])

  useEffect(() => {
    debugLog('app', 'Native app host mounted', { development: isDebugBuild })
    return () => {
      debugLog('app', 'Native app host unmounted')
      pipeRef.current?.destroy()
      pipeRef.current = null
    }
  }, [])

  const reply = useCallback(
    (requestId, result, error) => {
      if (!requestId) return
      sendToWebView({ method: 'reply', requestId, result, error })
    },
    [sendToWebView]
  )

  const handleMessage = useCallback(
    async (event) => {
      let message
      try {
        message = JSON.parse(event.nativeEvent.data)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        debugError('bridge', 'Received invalid JSON from WebView', reason)
        setStartupError(`Invalid message from app UI: ${reason}`)
        return
      }

      if (message.method === 'debugLog') {
        const { level, message: text, source } = message.payload ?? {}
        const log = level === 'error' || level === 'warn' ? console.error : console.log
        log(
          `[Buryad${Platform.OS === 'ios' ? 'iOS' : 'Android'}:${source ?? 'webview'}] ${String(text ?? '').slice(0, 1000)}`
        )
        return
      }

      debugLog('bridge', 'Received native bridge request', { method: message.method })
      try {
        let result
        switch (message.method) {
          case 'startWorker':
            if (message.payload?.specifier !== workerSpecifier) {
              throw new Error(`Unsupported worker: ${message.payload?.specifier}`)
            }
            startWorker()
            return
          case 'writeWorkerIPC':
            if (message.payload?.specifier !== workerSpecifier || !pipeRef.current) {
              throw new Error('The app worker is not running')
            }
            pipeRef.current.write(message.payload.data)
            return
          case 'restartApp':
            await restartApp()
            result = true
            break
          case 'showNativeNotification':
            result = await showNativeNotification(message.payload)
            break
          case 'yTranslate':
            result = await yTranslate(message.payload)
            break
          case 'gTranslate':
            result = await gTranslate(message.payload)
            break
          case 'burlangTranslate':
            result = await burlangTranslate(message.payload.text)
            break
          case 'clipboard.writeText':
            result = await Clipboard.setStringAsync(message.payload.text)
            break
          default:
            throw new Error(`Unsupported native bridge method: ${message.method}`)
        }
        reply(message.requestId, result)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        debugError('bridge', `Native bridge method failed: ${message.method}`, reason)
        if (!message.requestId) {
          setStartupError(reason)
          sendToWebView({
            event: 'worker-stderr',
            specifier: workerSpecifier,
            data: reason
          })
        }
        reply(message.requestId, undefined, reason)
      }
    },
    [reply, restartApp, sendToWebView, startWorker]
  )

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <StatusBar style='dark' />
      {startupError ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{startupError}</Text>
        </View>
      ) : null}
      <WebView
        ref={webViewRef}
        source={webViewSource}
        injectedJavaScriptBeforeContentLoaded={bridgeScript}
        onMessage={handleMessage}
        onLoadStart={(event) =>
          debugLog('webview', 'Page load started', { url: event.nativeEvent.url })
        }
        onLoadEnd={(event) =>
          debugLog('webview', 'Page load finished', {
            url: event.nativeEvent.url,
            title: event.nativeEvent.title,
            loading: event.nativeEvent.loading
          })
        }
        onError={(event) => {
          const { description, url, code } = event.nativeEvent
          debugError('webview', 'Page load failed', { description, url, code })
          setStartupError(description)
        }}
        onHttpError={(event) => {
          const { url, statusCode, description } = event.nativeEvent
          debugError('webview', 'HTTP error while loading app UI', { url, statusCode, description })
          setStartupError(`The app UI could not load (HTTP ${statusCode}).`)
        }}
        onRenderProcessGone={
          Platform.OS === 'android'
            ? (event) => {
                debugError('webview', 'Android WebView renderer exited', event.nativeEvent)
                setStartupError(
                  'The Android WebView renderer stopped unexpectedly. Check device logs.'
                )
              }
            : undefined
        }
        onShouldStartLoadWithRequest={({ url }) => {
          const allowed = isAllowedWebViewUrl(url)
          if (!allowed) debugLog('webview', 'Blocked navigation outside app assets', { url })
          return allowed
        }}
        originWhitelist={webViewOriginWhitelist}
        allowFileAccess
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        javaScriptEnabled
        domStorageEnabled
        mediaCapturePermissionGrantType='grantIfSameHostElsePrompt'
        mixedContentMode='never'
        setSupportMultipleWindows={false}
        style={styles.webView}
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loading}>
            <ActivityIndicator size='large' color='#1d4a3b' />
          </View>
        )}
      />
    </SafeAreaView>
  )
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#eef3ed'
  },
  webView: {
    flex: 1,
    backgroundColor: '#eef3ed'
  },
  loading: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#eef3ed'
  },
  errorBanner: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#f8dddd'
  },
  errorText: {
    color: '#752727'
  }
})
