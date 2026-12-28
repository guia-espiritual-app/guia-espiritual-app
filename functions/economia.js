/**
 * Motor económico · Fase 1: billetera y sincronización
 * ----------------------------------------------------
 * El juego (vía el puente) reporta sus contadores ABSOLUTOS por dispositivo.
 * El servidor calcula la diferencia contra el último reporte de ese dispositivo,
 * aplica topes y guarda cada movimiento. El saldo canjeable vive SOLO aquí.
 *
 * Firestore (solo lo escriben estas funciones):
 *   economia/{uid}                 saldo, dispositivos, contador diario, periodo
 *   economia/{uid}/movimientos/*   ganancias, pérdidas, retenidos, saldo inicial
 *   economia/{uid}/deseos/*        deseos sorpresa obtenidos (premio se asigna en Fase 3)
 *
 * Parámetros editables sin publicar app ni juego: documento config/economia
 *   { topes: { plumasPorReporte, plumasPorDia, reliquiasPorReporte, reliquiasPorDia,
 *              deseosPorDia, perdidaMaxPorReporte, saldoInicialMaxPlumas,
 *              saldoInicialMaxReliquias }, diasVigenciaDeseo }
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore')
const logger = require('firebase-functions/logger')

const TIPOS_RELIQUIA = ['grimorio', 'cristal', 'estrella', 'lampara', 'corona']

const CONFIG_POR_DEFECTO = {
  topes: {
    // La mayor ganancia individual del juego hoy es +50 (Laberinto).
    plumasPorReporte: 200,
    // PDF: ~967 plumas por recorrido de 60-90 min.
    plumasPorDia: 3000,
    reliquiasPorReporte: 3,
    reliquiasPorDia: 15,
    deseosPorDia: 3,
    // Pérdidas mayores se toman como "progreso reiniciado" y no descuentan saldo.
    perdidaMaxPorReporte: 60,
    // Lo que ya traían en el teléfono antes de conectar la economía.
    saldoInicialMaxPlumas: 3000,
    saldoInicialMaxReliquias: 15,
  },
  diasVigenciaDeseo: 30,
}

const MAX_VALOR = 10_000_000

function entero(valor) {
  const n = Math.floor(Number(valor))
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.min(n, MAX_VALOR)
}

/** seq es una marca de tiempo en ms: no cabe en MAX_VALOR. */
function enteroSeq(valor) {
  const n = Math.floor(Number(valor))
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

function limpiarEstado(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const reliquias = {}
  for (const t of TIPOS_RELIQUIA) reliquias[t] = entero(r.reliquias?.[t])
  return {
    plumas: entero(r.plumas),
    reliquiasTotal: entero(r.reliquiasTotal),
    reliquias,
    deseo: entero(r.deseo) > 0 ? 1 : 0,
  }
}

function fechaBogota(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

async function leerConfig(db) {
  try {
    const snap = await db.doc('config/economia').get()
    const data = snap.exists ? snap.data() : {}
    return {
      topes: { ...CONFIG_POR_DEFECTO.topes, ...(data.topes || {}) },
      diasVigenciaDeseo: Number(data.diasVigenciaDeseo) || CONFIG_POR_DEFECTO.diasVigenciaDeseo,
    }
  } catch (e) {
    logger.warn('No se pudo leer config/economia, uso valores por defecto', e)
    return CONFIG_POR_DEFECTO
  }
}

function saldoVacio() {
  const reliquias = {}
  for (const t of TIPOS_RELIQUIA) reliquias[t] = 0
  return { plumas: 0, reliquiasSagradas: 0, reliquias, deseos: 0 }
}

/** Lo que ve la app y el juego. */
function saldoPublico(doc) {
  const s = doc?.saldo || saldoVacio()
  return {
    plumas: entero(s.plumas),
    reliquias: entero(s.reliquiasSagradas),
    reliquiasPorTipo: TIPOS_RELIQUIA.reduce((acc, t) => {
      acc[t] = entero(s.reliquias?.[t])
      return acc
    }, {}),
    deseos: entero(s.deseos),
  }
}

/**
 * Callable: economiaSincronizar
 * Input: { dispositivo, seq, escena, estado: { plumas, reliquiasTotal, reliquias{...}, deseo }, base? }
 * Output: { saldo }
 */
exports.economiaSincronizar = onCall({ region: 'us-central1' }, async (request) => {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Debes iniciar sesión.')

  const data = request.data || {}
  const dispositivo = String(data.dispositivo || '').slice(0, 64)
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(dispositivo)) {
    throw new HttpsError('invalid-argument', 'Dispositivo inválido.')
  }
  const seq = enteroSeq(data.seq)
  const base = data.base === true
  const escena = String(data.escena || '').slice(0, 80)
  const estado = limpiarEstado(data.estado)

  const db = getFirestore()
  const config = await leerConfig(db)
  const topes = config.topes
  const ref = db.doc(`economia/${uid}`)
  const hoy = fechaBogota()

  const resultado = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const existe = snap.exists
    const actual = existe ? snap.data() : {}
    const saldo = { ...saldoVacio(), ...(actual.saldo || {}) }
    saldo.reliquias = { ...saldoVacio().reliquias, ...(actual.saldo?.reliquias || {}) }

    const dispositivos = actual.dispositivos || {}
    const previo = dispositivos[dispositivo]

    // Reporte viejo o repetido: no cambia nada.
    if (previo && seq <= enteroSeq(previo.seq)) {
      return { saldo: saldoPublico(actual), cambios: false }
    }

    let diario = actual.diario && actual.diario.fecha === hoy
      ? { ...actual.diario }
      : { fecha: hoy, plumas: 0, reliquias: 0, deseos: 0 }

    const movimientos = []
    const totales = { ganadas: 0, perdidas: 0, retenidas: 0, ...(actual.totales || {}) }
    const ahora = Timestamp.now()
    let deseosNuevos = 0

    const registrar = (tipo, recurso, cantidad, extra = {}) => {
      if (cantidad > 0) movimientos.push({ tipo, recurso, cantidad, escena, dispositivo, fecha: ahora, ...extra })
    }

    if (!previo) {
      // Primer reporte de este dispositivo: se toma como punto de partida.
      // Solo la PRIMERA vez del usuario se acredita lo que ya traía jugado.
      if (!existe) {
        const pIni = Math.min(estado.plumas, topes.saldoInicialMaxPlumas)
        saldo.plumas += pIni
        registrar('saldo_inicial', 'plumas', pIni, { reportado: estado.plumas })
        let rIniTotal = Math.min(estado.reliquiasTotal, topes.saldoInicialMaxReliquias)
        saldo.reliquiasSagradas += rIniTotal
        registrar('saldo_inicial', 'reliquiasSagradas', rIniTotal, { reportado: estado.reliquiasTotal })
        for (const t of TIPOS_RELIQUIA) {
          const v = Math.min(estado.reliquias[t], topes.saldoInicialMaxReliquias)
          saldo.reliquias[t] += v
          registrar('saldo_inicial', `reliquia_${t}`, v)
        }
        if (estado.deseo) {
          saldo.deseos += 1
          deseosNuevos += 1
          registrar('saldo_inicial', 'deseo', 1)
        }
      }
    } else if (!base) {
      // Con base=true el avance vino de otro teléfono (ya se contó allá):
      // solo se guarda como nuevo punto de partida.
      const ult = limpiarEstado(previo.ultimo)

      // --- Plumas ---
      const dP = estado.plumas - ult.plumas
      // Si las plumas bajaron de golpe, el jugador reinició el progreso:
      // en ese reporte no se descuenta nada del saldo.
      const reinicio = dP < 0 && -dP > topes.perdidaMaxPorReporte
      if (dP > 0) {
        const libreDia = Math.max(0, topes.plumasPorDia - entero(diario.plumas))
        const acept = Math.min(dP, topes.plumasPorReporte, libreDia)
        saldo.plumas += acept
        diario.plumas = entero(diario.plumas) + acept
        totales.ganadas += acept
        registrar('ganancia', 'plumas', acept)
        if (dP - acept > 0) {
          totales.retenidas += dP - acept
          registrar('retenido', 'plumas', dP - acept, { motivo: 'tope' })
        }
      } else if (dP < 0) {
        const perdida = -dP
        if (perdida <= topes.perdidaMaxPorReporte) {
          const real = Math.min(perdida, saldo.plumas)
          saldo.plumas -= real
          totales.perdidas += real
          registrar('perdida', 'plumas', real)
        } else {
          registrar('reinicio', 'plumas', perdida, { motivo: 'perdida_grande_ignorada' })
        }
      }

      // --- Reliquias (total y por tipo) ---
      const aplicarReliquia = (recurso, nuevo, anterior, getSaldo, setSaldo) => {
        const d = nuevo - anterior
        if (d > 0) {
          const libreDia = Math.max(0, topes.reliquiasPorDia - entero(diario.reliquias))
          const acept = Math.min(d, topes.reliquiasPorReporte, libreDia)
          setSaldo(getSaldo() + acept)
          registrar('ganancia', recurso, acept)
          if (d - acept > 0) registrar('retenido', recurso, d - acept, { motivo: 'tope' })
          return acept
        }
        if (d < 0) {
          if (reinicio || -d > topes.reliquiasPorReporte) {
            registrar('reinicio', recurso, -d, { motivo: 'perdida_grande_ignorada' })
          } else {
            // El juego gasta reliquias: se refleja sin bajar de 0.
            const real = Math.min(-d, getSaldo())
            setSaldo(getSaldo() - real)
            registrar('perdida', recurso, real)
          }
        }
        return 0
      }

      const ganTotal = aplicarReliquia(
        'reliquiasSagradas', estado.reliquiasTotal, ult.reliquiasTotal,
        () => saldo.reliquiasSagradas, (v) => { saldo.reliquiasSagradas = v }
      )
      for (const t of TIPOS_RELIQUIA) {
        aplicarReliquia(
          `reliquia_${t}`, estado.reliquias[t], ult.reliquias[t],
          () => saldo.reliquias[t], (v) => { saldo.reliquias[t] = v }
        )
      }
      diario.reliquias = entero(diario.reliquias) + ganTotal

      // --- Deseo sorpresa: pasa de 0 a 1 = ganó un deseo ---
      if (estado.deseo === 1 && ult.deseo === 0) {
        if (entero(diario.deseos) < topes.deseosPorDia) {
          saldo.deseos += 1
          deseosNuevos += 1
          diario.deseos = entero(diario.deseos) + 1
          registrar('ganancia', 'deseo', 1)
        } else {
          registrar('retenido', 'deseo', 1, { motivo: 'tope' })
        }
      }
    }

    dispositivos[dispositivo] = { ultimo: estado, seq, escena, actualizado: ahora }

    const periodo = actual.periodo || {}
    if (!periodo.inicio && saldo.plumas > 0) periodo.inicio = ahora

    tx.set(ref, {
      saldo,
      dispositivos,
      diario,
      totales,
      periodo,
      actualizado: FieldValue.serverTimestamp(),
      ...(existe ? {} : { creado: FieldValue.serverTimestamp() }),
    }, { merge: true })

    for (const m of movimientos) tx.create(ref.collection('movimientos').doc(), m)

    const expira = Timestamp.fromMillis(ahora.toMillis() + config.diasVigenciaDeseo * 86400000)
    for (let i = 0; i < deseosNuevos; i++) {
      tx.create(ref.collection('deseos').doc(), {
        estado: 'disponible',
        premio: null,
        obtenido: ahora,
        expira,
        dispositivo,
      })
    }

    return { saldo: saldoPublico({ saldo }), cambios: movimientos.length > 0 }
  })

  return { saldo: resultado.saldo }
})

/**
 * Callable: economiaSaldo
 * Output: { saldo }
 */
exports.economiaSaldo = onCall({ region: 'us-central1' }, async (request) => {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Debes iniciar sesión.')
  const snap = await getFirestore().doc(`economia/${uid}`).get()
  return { saldo: saldoPublico(snap.exists ? snap.data() : null) }
})

// Para pruebas
exports._interno = { limpiarEstado, saldoPublico, fechaBogota, CONFIG_POR_DEFECTO }
