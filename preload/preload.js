// preload/preload.js
// ─────────────────────────────────────────────────────────────────────────────
// PRELOAD SCRIPT — el puente seguro entre Main y Renderer.
//
// Este archivo tiene acceso a AMBOS mundos:
//   - Node.js APIs (porque Electron lo ejecuta en ese contexto)
//   - El objeto `window` del browser (porque corre antes del renderer)
//
// La regla de oro: exponer lo MINIMO necesario.
// El renderer nunca deberia tener acceso directo a Node.js.
//
// contextBridge.exposeInMainWorld(nombre, objeto) →
//   Crea window.electronAPI en el renderer con exactamente lo que definamos.
// ─────────────────────────────────────────────────────────────────────────────

const { contextBridge, ipcRenderer } = require('electron')

// ipcRenderer → permite enviar y recibir mensajes hacia/desde el Main Process.
// Es como un sistema de eventos entre los dos procesos.

contextBridge.exposeInMainWorld('electronAPI', {
  // ── Config ────────────────────────────────────────────────────────────────
  // invoke() es como un fetch: envia un mensaje al main y espera la respuesta.
  getConfig: () => ipcRenderer.invoke('get-config'),
  setConfig: (partial) => ipcRenderer.invoke('set-config', partial),

  // ── Grabacion ─────────────────────────────────────────────────────────────
  startRecording: () => ipcRenderer.invoke('start-recording'),
  stopRecording: () => ipcRenderer.invoke('stop-recording'),

  // ── Base de datos ──────────────────────────────────────────────────────────
  getSessions: () => ipcRenderer.invoke('get-sessions'),
  getLaps: (sessionId) => ipcRenderer.invoke('get-laps', sessionId),

  // ── Eventos PUSH desde el Main ────────────────────────────────────────────
  // A diferencia de invoke() (que es request/response),
  // on() escucha mensajes que el Main envia en cualquier momento.
  // Usaremos esto para actualizar el estado de la UI en tiempo real.
  onStatusUpdate:  (callback) => ipcRenderer.on('status-update',  (_event, data) => callback(data)),
  onLapCompleted:  (callback) => ipcRenderer.on('lap-completed',  (_event, data) => callback(data)),
  onTelemetryLive: (callback) => ipcRenderer.on('telemetry-live', (_event, data) => callback(data)),

  // Limpia los listeners al desmontar (buena practica para evitar memory leaks)
  removeAllListeners: (channel) => ipcRenderer.removeAllListeners(channel),
})
