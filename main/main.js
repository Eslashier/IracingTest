// main/main.js
// ─────────────────────────────────────────────────────────────────────────────
// MAIN PROCESS — punto de entrada de la app.
//
// Electron arranca aqui. Este archivo es Node.js puro y tiene acceso total
// al sistema operativo. Su unica responsabilidad en este momento es:
//   1. Inicializar la DB y el conector de iRacing
//   2. Crear la ventana principal
//   3. Registrar los handlers IPC
//   4. Manejar el ciclo de vida de la app (cerrar, minimizar, etc.)
// ─────────────────────────────────────────────────────────────────────────────

const { app, BrowserWindow } = require('electron')
const path = require('path')

const database    = require('./database')
const ipcHandlers = require('./ipc-handlers')
const iracing     = require('./iracing')
const recorder    = require('./recorder')
const config      = require('./config')

// app     → controla el ciclo de vida de la aplicacion
// BrowserWindow → crea y controla ventanas del navegador (el renderer)

let mainWindow = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'iRacing Telemetry',
    webPreferences: {
      // preload.js corre ANTES de que cargue el HTML del renderer.
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      // contextIsolation: true → contextos de Node.js y browser separados (seguro).
      contextIsolation: true,
      // nodeIntegration: false → el renderer NO puede usar require() de Node.
      nodeIntegration: false,
    },
  })

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))

  // DevTools en desarrollo — comentar para produccion
  mainWindow.webContents.openDevTools()

  // Registramos los handlers IPC pasando la ventana como referencia
  ipcHandlers.register(mainWindow)

  // Escuchamos eventos de iRacing para notificar al renderer
  iracing.on('connected', () => {
    console.log('[main] iRacing conectado, notificando renderer')
    mainWindow?.webContents.send('status-update', { status: 'connected' })
    if (config.getConfig().autoStartOnConnect) recorder.start()
  })

  iracing.on('disconnected', () => {
    console.log('[main] iRacing desconectado, notificando renderer')
    mainWindow?.webContents.send('status-update', { status: 'disconnected' })
    if (recorder.isRecording() && config.getConfig().autoStopOnSessionEnd) recorder.stop()
  })

  // Captura crashes del renderer con detalle
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[main] RENDERER CRASH:', JSON.stringify(details))
  })

  mainWindow.on('unresponsive', () => {
    console.error('[main] Ventana no responde')
  })

  // Esperamos a que el renderer termine de cargar ANTES de arrancar iRacing.
  // Si iRacing conecta antes de que el renderer este listo, el webContents.send crashea.
  mainWindow.webContents.once('did-finish-load', () => {
    console.log('[main] Renderer listo, arrancando conector de iRacing')
    iracing.start()
  })
}

// 'ready' se dispara cuando Electron termino de inicializarse.
app.whenReady().then(() => {
  // Inicializamos la base de datos antes de crear la ventana
  database.init()

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    // Si hay una grabacion activa, la guardamos antes de cerrar
    if (recorder.isRecording()) {
      recorder.stop().then(() => app.quit())
    } else {
      app.quit()
    }
  }
})
