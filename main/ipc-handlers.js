// main/ipc-handlers.js
// ─────────────────────────────────────────────────────────────────────────────
// Registra todos los canales IPC entre el Main y el Renderer.
//
// IPC (Inter-Process Communication) es el sistema de mensajeria de Electron.
// El renderer llama a window.electronAPI.algo() (definido en preload.js),
// que internamente envia un mensaje IPC al main.
// Aqui es donde esos mensajes llegan y se procesan.
//
// ipcMain.handle(canal, handler) →
//   Para mensajes request/response (como un fetch).
//   El renderer usa invoke() y espera la respuesta.
// ─────────────────────────────────────────────────────────────────────────────

const { ipcMain } = require('electron')

const iracing  = require('./iracing')
const recorder = require('./recorder')
const database = require('./database')
const config   = require('./config')

function register(mainWindow) {
  recorder.setMainWindow(mainWindow)

  // Envia telemetria en vivo al renderer a ~10Hz para actualizar las tarjetas del dashboard.
  // Usamos un intervalo independiente del recorder para que funcione aunque no se este grabando.
  setInterval(() => {
    if (!iracing.isConnected()) return
    const t = iracing.getTelemetrySnapshot()
    if (!t) return
    mainWindow.webContents.send('telemetry-live', {
      lap:   Number(t.Lap)      || 0,
      speed: Number(t.Speed)    * 3.6 || 0,
      rpm:   Math.round(Number(t.RPM)  || 0),
      fuel:  (Number(t.FuelLevel) || 0).toFixed(1),
    })
  }, 100)

  // ── Config ─────────────────────────────────────────────────────────────────
  ipcMain.handle('get-config', () => {
    return config.getConfig()
  })

  ipcMain.handle('set-config', (_event, partial) => {
    return config.setConfig(partial)
  })

  // ── Grabacion ───────────────────────────────────────────────────────────────
  ipcMain.handle('start-recording', () => {
    if (!iracing.isConnected()) {
      return { ok: false, error: 'iRacing no esta conectado' }
    }
    recorder.start()
    return { ok: true }
  })

  ipcMain.handle('stop-recording', async () => {
    const csvPath = await recorder.stop()
    return { ok: true, csvPath }
  })

  // ── Base de datos ───────────────────────────────────────────────────────────
  ipcMain.handle('get-sessions', () => {
    return database.getSessions()
  })

  ipcMain.handle('get-laps', (_event, sessionId) => {
    return database.getLapsForSession(sessionId)
  })
}

module.exports = { register }
