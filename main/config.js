// main/config.js
// ─────────────────────────────────────────────────────────────────────────────
// Gestiona la configuracion persistente de la app.
//
// Guarda un config.json en la carpeta de datos del usuario (app.getPath('userData')).
// En Windows eso es: C:\Users\<nombre>\AppData\Roaming\iracing-telemetry\
//
// Al arrancar: lee el archivo y lo mezcla con los defaults.
// Esto permite agregar nuevas opciones en el futuro sin romper configs existentes.
// ─────────────────────────────────────────────────────────────────────────────

const { app } = require('electron')
const path = require('path')
const fs   = require('fs')

const DEFAULTS = {
  sampleRateHz:         10,
  csvOutputDir:         path.join(app.getPath('documents'), 'iRacing Telemetry'),
  autoStartOnConnect:   false,
  autoStopOnSessionEnd: true,
  maxBufferMb:          150,
}

// Ruta al archivo de configuracion
const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json')

// Config en memoria — se carga una vez al inicio
let _config = null

function getConfig() {
  if (_config) return _config

  let saved = {}
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf-8')
    saved = JSON.parse(raw)
  } catch {
    // El archivo no existe aun (primera vez) o tiene un JSON invalido.
    // En ambos casos usamos solo los defaults.
  }

  // Mezclamos: los defaults como base, sobreescritos por lo que haya guardado.
  // Si en el futuro agregamos una nueva opcion a DEFAULTS,
  // los usuarios con config vieja la obtendran automaticamente.
  _config = { ...DEFAULTS, ...saved }

  // Guardamos de vuelta para persistir cualquier nuevo default que se haya agregado.
  _persist()

  return _config
}

function setConfig(partial) {
  const current = getConfig()

  // Validaciones
  if (partial.sampleRateHz !== undefined) {
    partial.sampleRateHz = Math.max(1, Math.min(60, parseInt(partial.sampleRateHz) || 10))
  }

  _config = { ...current, ...partial }
  _persist()
  return _config
}

function _persist() {
  try {
    // Nos aseguramos de que la carpeta exista antes de escribir
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true })
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(_config, null, 2), 'utf-8')
  } catch (err) {
    console.error('[config] Error al guardar config.json:', err.message)
  }
}

module.exports = { getConfig, setConfig }
