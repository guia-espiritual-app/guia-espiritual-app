import { deleteDoc, doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase'

/**
 * Avance del juego guardado en la cuenta: users/{uid}/juego/avance
 *   { rev, sesion, dispositivo, datos (JSON), actualizado }
 *
 * Además queda una copia en el teléfono (almacenamiento de la app, que sí es
 * permanente) para no perder lo último si se cierra de golpe o no hay internet.
 */
const ESPERA_NUBE_MS = 10000
const MAX_BYTES = 950000 // Firestore admite 1 MiB por documento
const CLAVE_DISPOSITIVO = 'gu:juego:dispositivo'

const refAvance = (uid) => doc(db, 'users', uid, 'juego', 'avance')
const claveCopia = (uid) => `gu:juego:avance:${uid}`

function idAleatorio(prefijo) {
  let s = ''
  for (let i = 0; i < 4; i++) s += Math.random().toString(36).slice(2, 8)
  return prefijo + s
}

export const nuevaSesion = () => idAleatorio('ses_')

let dispositivoMemoria = null
export function idDispositivo() {
  try {
    const guardado = localStorage.getItem(CLAVE_DISPOSITIVO)
    if (guardado) return guardado
  } catch {
    /* sin almacenamiento */
  }
  dispositivoMemoria = dispositivoMemoria || idAleatorio('dev_')
  try {
    localStorage.setItem(CLAVE_DISPOSITIVO, dispositivoMemoria)
  } catch {
    /* sin almacenamiento */
  }
  return dispositivoMemoria
}

function leerCopia(uid) {
  try {
    const copia = JSON.parse(localStorage.getItem(claveCopia(uid)) || 'null')
    return copia && typeof copia.datos === 'string' ? copia : null
  } catch {
    return null
  }
}

/** copia: { base, sesion, pendiente, datos } */
export function guardarCopia(uid, copia) {
  try {
    localStorage.setItem(claveCopia(uid), JSON.stringify(copia))
  } catch (e) {
    console.warn('[Juego] No se pudo guardar la copia local:', e?.message)
  }
}

function conLimite(promesa, ms) {
  let id
  const limite = new Promise((_, rechazar) => {
    id = setTimeout(() => rechazar(new Error('Tiempo de espera agotado')), ms)
  })
  return Promise.race([promesa, limite]).finally(() => clearTimeout(id))
}

/**
 * Devuelve { datos, base, pendiente, otroDispositivo, guardar }.
 * guardar=false: no se pudo saber qué hay en la nube, así que en esta sesión
 * no se escribe nada para no pisar un avance bueno.
 */
export async function cargarAvance(uid) {
  const copia = leerCopia(uid)
  let nube
  try {
    const snap = await conLimite(getDoc(refAvance(uid)), ESPERA_NUBE_MS)
    nube = snap.exists() ? snap.data() : null
  } catch (error) {
    console.warn('[Juego] No se pudo leer el avance de la nube:', error?.message)
    if (!copia) return { datos: null, base: 0, pendiente: false, otroDispositivo: false, guardar: false }
    return { datos: copia.datos, base: copia.base, pendiente: !!copia.pendiente, otroDispositivo: false, guardar: true }
  }

  const rev = Number(nube?.rev) || 0
  const copiaVigente =
    copia?.pendiente && (copia.base === rev || (nube?.sesion && nube.sesion === copia.sesion))
  if (copiaVigente) {
    return { datos: copia.datos, base: rev, pendiente: true, otroDispositivo: false, guardar: true }
  }
  return {
    datos: typeof nube?.datos === 'string' ? nube.datos : null,
    base: rev,
    pendiente: false,
    otroDispositivo: !!nube && nube.dispositivo !== idDispositivo(),
    guardar: true,
  }
}

/** Guarda y devuelve la nueva rev, o lanza error.code='avance/conflicto'. */
export async function subirAvance(uid, { datos, base, sesion }) {
  if (new Blob([datos]).size > MAX_BYTES) {
    const error = new Error('El avance del juego es demasiado grande para guardarlo')
    error.code = 'avance/muy-grande'
    throw error
  }
  const ref = refAvance(uid)
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    const rev = snap.exists() ? Number(snap.data().rev) || 0 : 0
    if (rev !== base && snap.data()?.sesion !== sesion) {
      const error = new Error('El avance cambió en otro dispositivo')
      error.code = 'avance/conflicto'
      throw error
    }
    tx.set(ref, {
      rev: rev + 1,
      sesion,
      dispositivo: idDispositivo(),
      datos,
      actualizado: serverTimestamp(),
    })
    return rev + 1
  })
}

/** Eliminar cuenta. */
export async function borrarAvance(uid) {
  await deleteDoc(refAvance(uid))
  try {
    localStorage.removeItem(claveCopia(uid))
  } catch {
    /* sin almacenamiento */
  }
}
