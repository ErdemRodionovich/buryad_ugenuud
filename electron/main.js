/* global MAIN_WINDOW_VITE_DEV_SERVER_URL */

const { app, BrowserWindow, ipcMain, Notification, session } = require('electron')
const os = require('os')
const path = require('path')
const fs = require('fs')
const PearRuntime = require('pear-runtime')
const FramedStream = require('framed-stream')
import { Translate } from '@google-cloud/translate/build/src/v2'

const { isMac, isLinux, isWindows } = require('which-runtime')
const { command, flag } = require('paparam')
const pkg = require(path.join(app.getAppPath(), 'package.json'))
const { name, productName, version, upgrade } = pkg

const protocol = name
const mainWorkerSpecifier = '/workers/main.js'

const workers = new Map()

const appName = productName ?? name

const outLogStream = fs.createWriteStream(path.join(app.getPath('logs'), 'worker-output.log'), {
  flags: 'a'
})

const cmd = command(
  appName,
  flag('--storage <dir>', 'pass custom storage to pear-runtime'),
  flag('--no-updates', 'start without OTA updates'),
  flag('--no-sandbox', 'start without Chromium sandbox').hide()
)

cmd.parse(app.isPackaged ? process.argv.slice(1) : process.argv.slice(2))

const pearStore = cmd.flags.storage
const updates = cmd.flags.updates

if (pearStore) app.setPath('userData', pearStore)

ipcMain.on('pkg', (evt) => {
  evt.returnValue = pkg
})
ipcMain.handle('app:showNativeNotification', (_evt, notification) => {
  if (!Notification.isSupported()) return false
  if (
    typeof notification?.title !== 'string' ||
    typeof notification?.body !== 'string' ||
    !notification.title ||
    !notification.body
  ) {
    throw new Error('A notification title and body are required')
  }
  new Notification({
    title: notification.title.slice(0, 100),
    body: notification.body.slice(0, 500)
  }).show()
  return true
})

function getAppPath() {
  if (!app.isPackaged) return null
  if (isLinux && process.env.APPIMAGE) return process.env.APPIMAGE
  if (isWindows) return process.execPath
  return path.join(process.resourcesPath, '..', '..')
}

function sendToAll(name, data) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(name, data)
  }
}

function getWorker(specifier) {
  console.log('getWorker called with ', specifier)
  if (workers.has(specifier)) return workers.get(specifier)
  const appPath = getAppPath()
  let dir = null
  if (pearStore) {
    console.log('pear store: ' + pearStore)
    dir = pearStore
  } else if (appPath === null) {
    dir = path.join(os.tmpdir(), 'pear', appName)
  } else {
    const isSnap = !!process.env.SNAP_USER_COMMON
    const linuxConfigHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
    dir = isMac
      ? path.join(os.homedir(), 'Library', 'Application Support', appName)
      : isLinux
        ? isSnap
          ? path.join(process.env.SNAP_USER_COMMON, appName)
          : path.join(linuxConfigHome, appName)
        : path.join(os.homedir(), 'AppData', 'Local', appName)
  }

  const extension = isLinux ? '.AppImage' : isMac ? '.app' : '.msix'
  console.log(
    'getWorker dir:',
    dir,
    ' updates:',
    updates,
    ' version:',
    version,
    ' upgrade:',
    upgrade,
    ' productName:',
    productName,
    ' appPath:',
    appPath
  )
  const argsForWorker = [
    '--inspect',
    '--inspect-port',
    '9230',
    '--updates',
    updates,
    '--version',
    version,
    '--upgrade',
    upgrade,
    '--productName',
    productName + extension,
    '--dir',
    dir
  ]
  if (appPath) {
    argsForWorker.push('--appPath')
    argsForWorker.push(appPath)
  }
  const worker = PearRuntime.run(path.join(app.getAppPath(), specifier), argsForWorker)
  console.log('getWorker worker created')
  const pipe = new FramedStream(worker)

  function sendWorkerStdout(data) {
    outLogStream.write(data)
    outLogStream.write('\n')
    sendToAll('pear:worker:stdout:' + specifier, data)
  }
  function sendWorkerStderr(data) {
    outLogStream.write(data)
    outLogStream.write('\n')
    sendToAll('pear:worker:stderr:' + specifier, data)
  }
  function sendWorkerIPC(data) {
    sendToAll('pear:worker:ipc:' + specifier, data)
  }
  function onBeforeQuit() {
    pipe.destroy()
  }
  ipcMain.handle('pear:worker:writeIPC:' + specifier, (evt, data) => {
    return pipe.write(data)
  })
  workers.set(specifier, pipe)
  pipe.on('data', sendWorkerIPC)
  worker.stdout.on('data', sendWorkerStdout)
  worker.stderr.on('data', sendWorkerStderr)
  worker.once('exit', (code) => {
    app.removeListener('before-quit', onBeforeQuit)
    ipcMain.removeHandler('pear:worker:writeIPC:' + specifier)
    pipe.removeListener('data', sendWorkerIPC)
    worker.stdout.removeListener('data', sendWorkerStdout)
    worker.stderr.removeListener('data', sendWorkerStderr)
    sendToAll('pear:worker:exit:' + specifier, code)
    workers.delete(specifier)
  })
  app.on('before-quit', onBeforeQuit)
  console.log('getWorker worker returned ', specifier)
  return pipe
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  })

  const devServerUrl = MAIN_WINDOW_VITE_DEV_SERVER_URL

  if (devServerUrl) {
    await win.loadURL(devServerUrl)
    win.webContents.openDevTools()
    return
  }

  await win.loadFile(path.join(__dirname, '..', 'renderer', 'main_window', 'index.html'))
}

ipcMain.handle('pear:applyUpdate', () => {
  const pipe = getWorker(mainWorkerSpecifier)

  return new Promise((resolve, reject) => {
    function onData(data) {
      const message = data.toString()

      if (message === 'pear:updateApplied') {
        pipe.removeListener('data', onData)
        resolve()
      }
    }

    pipe.on('data', onData)
    pipe.write('pear:applyUpdate')
  })
})
ipcMain.handle('pear:startWorker', (evt, filename) => {
  getWorker(filename)
  return true
})
ipcMain.handle('app:afterUpdate', () => {
  if (isLinux && process.env.APPIMAGE) {
    app.relaunch({
      execPath: process.env.APPIMAGE,
      args: [
        '--appimage-extract-and-run',
        ...process.argv.slice(1).filter((arg) => arg !== '--appimage-extract-and-run')
      ]
    })
  } else if (!isWindows) {
    app.relaunch()
  }
  app.quit()
})
ipcMain.handle('app:restart', () => {
  if (isLinux && process.env.APPIMAGE) {
    app.relaunch({
      execPath: process.env.APPIMAGE,
      args: [
        '--appimage-extract-and-run',
        ...process.argv.slice(1).filter((arg) => arg !== '--appimage-extract-and-run')
      ]
    })
  } else {
    app.relaunch()
  }
  app.quit()
})
ipcMain.handle('yandex-translate', async (event, { text, apiKey, folderId, targetLang }) => {
  try {
    const response = await fetch('https://translate.api.cloud.yandex.net/translate/v2/translate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Api-Key ${apiKey}`
      },
      body: JSON.stringify({
        texts: [text],
        targetLanguageCode: targetLang,
        folderId: folderId
      })
    });

    const data = await response.json();
    if (data.translations) {
      return data.translations[0].text;
    } else if (data.message) {
      throw Error('Cannot translate via Yandex: ' + data.message)
    } else {
      throw Error('Received unsupported response from Yandex Translate: ' + JSON.stringify(data))
    }
  } catch (error) {
    console.error('Translation error:', error);
    return 'Translation failed';
  }
});
ipcMain.handle('google-translate', async (event, { text, apiKey, projectID, targetLang }) => {
  try {
    const translateClient = new Translate({
      projectId: projectID,
      key: apiKey
    })
    const [translation] = await translateClient.translate(text, targetLang)
    return translation
  } catch (error) {
    console.error('Translation error:', error);
    return 'Translation failed';
  }
});
ipcMain.handle('burlang-translate', async (event, { text }) => {
  try {
    const url = new URL('https://burlang.ru/api/v1/russian-word/translate')
    url.searchParams.set('q', text)
    const response = await fetch(url)

    if (response.status === 404) return 'No translation found'
    if (!response.ok) {
      throw new Error(`Burlang returned HTTP ${response.status}`)
    }

    const data = await response.json()
    if (!Array.isArray(data.translations)) {
      throw new Error('Received unsupported response from Burlang')
    }
    return (
      data.translations.map(({ value }) => value).filter(Boolean).join(', ') ||
      'No translation found'
    )
  } catch (error) {
    console.error('Burlang Translate error:', error)
    return 'Translation failed'
  }
});

function handleDeepLink(url) {
  console.log('deep link:', url)
}

app.setAsDefaultProtocolClient(protocol)

app.on('open-url', (evt, url) => {
  evt.preventDefault()
  handleDeepLink(url)
})

const lock = app.requestSingleInstanceLock()

if (!lock) {
  app.quit()
} else {
  app.on('second-instance', (evt, args) => {
    const url = args.find((arg) => arg.startsWith(protocol + '://'))
    if (url) handleDeepLink(url)
  })

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler(
      (_webContents, permission, callback, details) => {
        callback(
          permission === 'media' &&
            details.mediaTypes?.includes('video') &&
            !details.mediaTypes.includes('audio')
        )
      }
    )
    createWindow().catch((err) => {
      console.error('Failed to create window:', err)
      app.quit()
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow().catch((err) => {
          console.error('Failed to create window:', err)
        })
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
