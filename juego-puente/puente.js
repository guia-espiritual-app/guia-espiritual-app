/*
 * Puente Juego <-> App · Las Aventuras del Maestro Gu
 * ----------------------------------------------------
 * Se agrega automáticamente al export HTML5 de GDevelop con publicar-juego.sh.
 * No hay que tocar nada en GDevelop.
 *
 * Qué hace:
 *  1. Lee las variables globales de la economía (plumas, reliquias, deseo)
 *     y avisa a la app cada vez que cambian (la app las valida en el servidor).
 *  2. Conecta los botones de la escena "CanjeDeRecompensas" con la app
 *     (el juego ya llama a window.GuCanjeAbrirServicio si existe).
 *  3. Conecta el botón "Volver a la app" de Configuración.
 *  4. Muestra en los contadores de canje el saldo real que manda el servidor.
 *  5. Guarda el avance del juego en la cuenta del usuario (lo hace la app) y lo
 *     restaura ANTES de que arranque el juego. Dentro de un iframe, el teléfono
 *     puede borrar localStorage al cerrar la app, así que no se puede confiar en él.
 *
 * Si el juego se abre solo (sin la app alrededor) no hace nada.
 */
(function () {
  'use strict'

  var VERSION = 2
  var FUENTE_JUEGO = 'gu-juego'
  var FUENTE_APP = 'gu-app'
  var ESCENA_CANJE = 'CanjeDeRecompensas'
  var PREFIJO_PUENTE = 'MaestroGu:puente:'
  var CLAVE_DUENO = 'MaestroGu:puente:dueno'
  var CLAVE_DISPOSITIVO = 'MaestroGu:puente:dispositivo'
  var CLAVE_SEQ = 'MaestroGu:puente:seq'
  var INTERVALO_LECTURA_MS = 1000

  var VARS = {
    plumas: 'Plumas',
    reliquiasTotal: 'ReliquiasSagradas',
    grimorio: 'ReliquiaGrimorio',
    cristal: 'ReliquiaCristal',
    estrella: 'ReliquiaEstrella',
    lampara: 'ReliquiaLampara',
    corona: 'ReliquiaCorona',
    deseo: 'DeseoSorpresaDisponible',
  }

  // Solo tiene sentido dentro de la app (iframe).
  var enIframe = false
  try {
    enIframe = window.parent && window.parent !== window
  } catch (e) {
    enIframe = true
  }
  if (!enIframe) return

  // ---------- Almacenamiento ----------
  // Si el navegador bloquea localStorage dentro del iframe, se usa uno en memoria:
  // el juego funciona igual y el avance se guarda en la cuenta.
  var guardar = null
  function usarMemoria(inicial) {
    var datos = {}
    for (var k in inicial || {}) datos[k] = String(inicial[k])
    var memoria = {
      getItem: function (k) {
        return Object.prototype.hasOwnProperty.call(datos, k) ? datos[k] : null
      },
      setItem: function (k, v) {
        datos[String(k)] = String(v)
        if (guardar) guardar(String(k))
      },
      removeItem: function (k) {
        delete datos[k]
        if (guardar) guardar(String(k))
      },
      clear: function () {
        datos = {}
        if (guardar) guardar('')
      },
      key: function (i) {
        return Object.keys(datos)[i] || null
      },
    }
    Object.defineProperty(memoria, 'length', {
      get: function () {
        return Object.keys(datos).length
      },
    })
    try {
      Object.defineProperty(window, 'localStorage', { configurable: true, value: memoria })
    } catch (e) {
      /* no se pudo reemplazar */
    }
  }

  try {
    window.localStorage.setItem(PREFIJO_PUENTE + 'prueba', '1')
    window.localStorage.removeItem(PREFIJO_PUENTE + 'prueba')
    // Avisa cada vez que el juego guarda algo.
    var setOriginal = Storage.prototype.setItem
    var removeOriginal = Storage.prototype.removeItem
    var clearOriginal = Storage.prototype.clear
    Storage.prototype.setItem = function (k, v) {
      setOriginal.call(this, k, v)
      if (guardar) guardar(String(k))
    }
    Storage.prototype.removeItem = function (k) {
      removeOriginal.call(this, k)
      if (guardar) guardar(String(k))
    }
    Storage.prototype.clear = function () {
      clearOriginal.call(this)
      if (guardar) guardar('')
    }
  } catch (e) {
    usarMemoria({})
  }

  function esDelPuente(clave) {
    return clave.indexOf(PREFIJO_PUENTE) === 0
  }

  function clavesDelJuego() {
    var claves = []
    for (var i = 0; i < window.localStorage.length; i++) {
      var k = window.localStorage.key(i)
      if (k !== null && !esDelPuente(k)) claves.push(k)
    }
    return claves
  }

  function leerAvance() {
    var datos = {}
    clavesDelJuego().forEach(function (k) {
      datos[k] = window.localStorage.getItem(k)
    })
    return datos
  }

  function borrarAvance() {
    clavesDelJuego().forEach(function (k) {
      window.localStorage.removeItem(k)
    })
  }

  function escribirAvance(datos) {
    try {
      borrarAvance()
      for (var k in datos) {
        if (!esDelPuente(k) && typeof datos[k] === 'string') window.localStorage.setItem(k, datos[k])
      }
    } catch (e) {
      usarMemoria(datos)
    }
  }

  function leerLS(clave) {
    try {
      return window.localStorage.getItem(clave)
    } catch (e) {
      return null
    }
  }
  function escribirLS(clave, valor) {
    try {
      window.localStorage.setItem(clave, valor)
    } catch (e) {
      /* sin almacenamiento: seguimos igual */
    }
  }

  function idAleatorio() {
    var s = ''
    for (var i = 0; i < 4; i++) s += Math.random().toString(36).slice(2, 8)
    return 'dev_' + s
  }

  var dispositivo = leerLS(CLAVE_DISPOSITIVO)
  if (!dispositivo) {
    dispositivo = idAleatorio()
    escribirLS(CLAVE_DISPOSITIVO, dispositivo)
  }
  var seq = parseInt(leerLS(CLAVE_SEQ) || '0', 10) || 0
  // true = el avance vino de otro teléfono: el servidor lo toma como punto de
  // partida y no lo cuenta como plumas recién ganadas.
  var esBase = false

  function enviar(mensaje) {
    mensaje.fuente = FUENTE_JUEGO
    mensaje.v = VERSION
    try {
      window.parent.postMessage(mensaje, '*')
    } catch (e) {
      /* la app no está escuchando */
    }
  }

  // ---------- Avance del juego en la cuenta ----------
  var resuelto = false
  var puedeGuardar = false
  var alResolver = []
  var hayCambios = false
  var temporizador = null
  var ESPERA_SIN_APP_MS = 4000
  var ESPERA_CON_APP_MS = 20000

  function enviarAvance() {
    clearTimeout(temporizador)
    temporizador = null
    if (!puedeGuardar || !hayCambios) return
    hayCambios = false
    enviar({ tipo: 'avance', datos: leerAvance() })
  }

  function resolver() {
    if (resuelto) return
    resuelto = true
    clearInterval(pedidos)
    clearTimeout(limite)
    guardar = function (clave) {
      if (!puedeGuardar || esDelPuente(clave)) return
      hayCambios = true
      if (!temporizador) temporizador = setTimeout(enviarAvance, 1000)
    }
    alResolver.forEach(function (fn) {
      fn()
    })
    alResolver = []
  }

  function recibirAvance(datos) {
    if (resuelto) return
    var dueno = String(datos.dueno || '')
    var duenoLocal = leerLS(CLAVE_DUENO)
    if (datos.datos && typeof datos.datos === 'object') {
      escribirAvance(datos.datos)
      esBase = datos.base === true
    } else if (duenoLocal && duenoLocal !== dueno) {
      // El avance de este teléfono es de otra cuenta.
      escribirAvance({})
    }
    escribirLS(CLAVE_DUENO, dueno)
    if (/^[A-Za-z0-9_-]{8,64}$/.test(datos.dispositivo || '')) {
      dispositivo = datos.dispositivo
      escribirLS(CLAVE_DISPOSITIVO, dispositivo)
    }
    puedeGuardar = datos.guardar === true
    resolver()
    if (puedeGuardar && !datos.datos && clavesDelJuego().length) {
      // Primera vez: el avance que ya había en el teléfono pasa a la cuenta.
      hayCambios = true
      enviarAvance()
    }
  }

  // index.html llama a esto en lugar de arrancar el juego directamente.
  window.__guEsperarAvance = function (fn) {
    if (resuelto) fn()
    else alResolver.push(fn)
  }

  // ---------- Lectura del juego ----------
  function juego() {
    return window.__guGame || null
  }

  function escenaActual(game) {
    try {
      var stack = game.getSceneStack ? game.getSceneStack() : game._sceneStack
      var escena = stack && (stack.getCurrentScene ? stack.getCurrentScene() : null)
      if (!escena && stack && stack._stack && stack._stack.length) {
        escena = stack._stack[stack._stack.length - 1]
      }
      return escena || null
    } catch (e) {
      return null
    }
  }

  function numero(game, nombre) {
    try {
      var vars = game.getVariables()
      if (vars.has && !vars.has(nombre)) return 0
      var n = vars.get(nombre).getAsNumber()
      return isFinite(n) && n > 0 ? Math.floor(n) : 0
    } catch (e) {
      return 0
    }
  }

  function leerEstado(game) {
    return {
      plumas: numero(game, VARS.plumas),
      reliquiasTotal: numero(game, VARS.reliquiasTotal),
      reliquias: {
        grimorio: numero(game, VARS.grimorio),
        cristal: numero(game, VARS.cristal),
        estrella: numero(game, VARS.estrella),
        lampara: numero(game, VARS.lampara),
        corona: numero(game, VARS.corona),
      },
      deseo: numero(game, VARS.deseo) > 0 ? 1 : 0,
    }
  }

  // El juego arranca con las plumas en 0 y luego carga su guardado. Hasta que
  // no lo cargue no se reporta nada, o esas plumas contarían como ganadas.
  var arrancoEn = 0
  function guardadoCargado(game) {
    if (!resuelto || !escenaActual(game)) return false
    if (!arrancoEn) arrancoEn = Date.now()
    return game.__guLegacyLoaded === true || Date.now() - arrancoEn > 30000
  }

  var ultimoEnviado = null

  function revisar(forzar) {
    var game = juego()
    if (!game || !guardadoCargado(game)) return
    var estado = leerEstado(game)
    var huella = JSON.stringify(estado)
    if (!forzar && huella === ultimoEnviado) return
    ultimoEnviado = huella
    seq = Math.max(seq + 1, Date.now())
    escribirLS(CLAVE_SEQ, String(seq))
    var escena = escenaActual(game)
    enviar({
      tipo: 'estado',
      dispositivo: dispositivo,
      seq: seq,
      escena: escena && escena.getName ? escena.getName() : '',
      estado: estado,
      base: esBase,
    })
    esBase = false
  }

  // ---------- Saldo del servidor en la pantalla de canje ----------
  var saldoServidor = null

  function ponerTexto(escena, objeto, valor) {
    try {
      var lista = escena.getObjects(objeto)
      if (lista && lista[0] && lista[0].setString) {
        var texto = String(valor)
        if (lista[0].getString && lista[0].getString() === texto) return
        lista[0].setString(texto)
      }
    } catch (e) {
      /* objeto no existe en esta versión */
    }
  }

  function pintarSaldo() {
    if (!saldoServidor) return
    var game = juego()
    if (!game) return
    var escena = escenaActual(game)
    if (!escena || !escena.getName || escena.getName() !== ESCENA_CANJE) return
    ponerTexto(escena, 'SaldoPlumas', saldoServidor.plumas)
    ponerTexto(escena, 'SaldoReliquias', saldoServidor.reliquias)
    ponerTexto(escena, 'SaldoDeseos', saldoServidor.deseos)
  }

  window.addEventListener('message', function (evento) {
    if (evento.source !== window.parent) return
    var datos = evento.data
    if (!datos || datos.fuente !== FUENTE_APP) return
    if (datos.tipo === 'avance') {
      recibirAvance(datos)
    } else if (datos.tipo === 'avanceCargando') {
      if (!appConfirmo) {
        appConfirmo = true
        clearTimeout(limite)
        limite = setTimeout(resolver, ESPERA_CON_APP_MS)
      }
    } else if (datos.tipo === 'saldo' && datos.saldo) {
      saldoServidor = {
        plumas: Math.max(0, Math.floor(Number(datos.saldo.plumas) || 0)),
        reliquias: Math.max(0, Math.floor(Number(datos.saldo.reliquias) || 0)),
        deseos: Math.max(0, Math.floor(Number(datos.saldo.deseos) || 0)),
      }
      pintarSaldo()
    } else if (datos.tipo === 'pedirEstado') {
      revisar(true)
    }
  })

  // ---------- Botones de canje (la escena ya llama a esta función) ----------
  window.GuCanjeAbrirServicio = function (payload) {
    payload = payload || {}
    enviar({
      tipo: 'canje',
      servicio: String(payload.servicio || ''),
      ruta: String(payload.ruta || ''),
      saldosInformativos: payload.saldosInformativos || null,
    })
  }

  // ---------- Botón "volver a la app" de Configuración ----------
  window.addEventListener('guiaespiritual:volverALaApp', function (evento) {
    if (evento && evento.preventDefault) evento.preventDefault()
    enviar({ tipo: 'volver' })
  })

  // ---------- Arranque ----------
  // Una versión vieja de la app no contesta: el juego arranca con lo que haya aquí.
  var appConfirmo = false
  var limite = setTimeout(resolver, ESPERA_SIN_APP_MS)
  var pedidos = setInterval(pedirAvance, 500)
  function pedirAvance() {
    if (!appConfirmo) enviar({ tipo: 'pedirAvance' })
  }
  pedirAvance()

  var arranque = setInterval(function () {
    if (!juego()) return
    clearInterval(arranque)
    enviar({ tipo: 'listo', dispositivo: dispositivo })
    revisar(true)
    setInterval(function () {
      revisar(false)
    }, INTERVALO_LECTURA_MS)
    setInterval(pintarSaldo, 250)
  }, 300)

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      revisar(false)
      enviarAvance()
    }
  })
  window.addEventListener('pagehide', enviarAvance)
})()
