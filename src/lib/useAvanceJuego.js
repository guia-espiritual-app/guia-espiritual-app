import { useCallback, useEffect, useRef, useState } from 'react'
import { auth } from '../firebase'
import { cargarAvance, guardarCopia, idDispositivo, nuevaSesion, subirAvance } from './avanceJuego'

const SUBIR_CADA_MS = 8000
const REINTENTO_MS = 15000

/**
 * Conecta el avance del juego (mensajes del puente) con la cuenta del usuario.
 * conflicto=true: jugó en otro teléfono mientras este estaba abierto.
 */
export function useAvanceJuego(enviarAlJuego) {
  const [conflicto, setConflicto] = useState(false)
  // { uid, sesion, base, guardar, datos, pendiente }
  const estadoRef = useRef(null)
  const cargaRef = useRef(null)
  const subiendoRef = useRef(false)
  const timerRef = useRef(null)
  const subirRef = useRef(null)

  const programar = useCallback((ms) => {
    if (timerRef.current) return
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      subirRef.current?.()
    }, ms)
  }, [])

  const subir = useCallback(async () => {
    const e = estadoRef.current
    if (!e?.guardar || !e.pendiente || subiendoRef.current) return
    clearTimeout(timerRef.current)
    timerRef.current = null
    subiendoRef.current = true
    const datos = e.datos
    try {
      e.base = await subirAvance(e.uid, { datos, base: e.base, sesion: e.sesion })
      e.pendiente = e.datos !== datos
      guardarCopia(e.uid, { base: e.base, sesion: e.sesion, pendiente: e.pendiente, datos: e.datos })
      if (e.pendiente) programar(SUBIR_CADA_MS)
    } catch (error) {
      if (error?.code === 'avance/conflicto') {
        e.guardar = false
        if (estadoRef.current === e) setConflicto(true)
      } else {
        console.warn('[Juego] No se pudo guardar el avance:', error?.message)
        if (error?.code !== 'avance/muy-grande') programar(REINTENTO_MS)
      }
    } finally {
      subiendoRef.current = false
    }
  }, [programar])

  useEffect(() => {
    subirRef.current = subir
  }, [subir])

  /** El juego pide su avance antes de arrancar. */
  const alPedir = useCallback(() => {
    enviarAlJuego({ tipo: 'avanceCargando' })
    const uid = auth.currentUser?.uid
    // Si el juego se recargó solo, vuelve a pedirlo: se atiende de nuevo.
    if (!uid || (cargaRef.current && !cargaRef.current.lista)) return
    const carga = { lista: false }
    cargaRef.current = carga
    cargarAvance(uid).then((r) => {
      if (cargaRef.current !== carga) return
      carga.lista = true
      let datos = null
      try {
        datos = r.datos ? JSON.parse(r.datos) : null
      } catch {
        datos = null
      }
      estadoRef.current = {
        uid,
        sesion: nuevaSesion(),
        base: r.base,
        guardar: r.guardar,
        datos: r.datos,
        pendiente: r.pendiente,
      }
      enviarAlJuego({
        tipo: 'avance',
        datos,
        dueno: uid,
        dispositivo: idDispositivo(),
        base: r.otroDispositivo,
        guardar: r.guardar,
      })
      if (r.pendiente) subirRef.current?.()
    })
  }, [enviarAlJuego])

  /** El juego guardó algo. */
  const alCambiar = useCallback(
    (datos) => {
      const e = estadoRef.current
      if (!e?.guardar || !datos || typeof datos !== 'object') return
      const texto = JSON.stringify(datos)
      if (texto === e.datos) return
      e.datos = texto
      e.pendiente = true
      guardarCopia(e.uid, { base: e.base, sesion: e.sesion, pendiente: true, datos: texto })
      if (document.visibilityState === 'hidden') subirRef.current?.()
      else programar(SUBIR_CADA_MS)
    },
    [programar]
  )

  /** Vuelve a pedir el avance (se usa al recargar el juego tras un conflicto). */
  const reiniciar = useCallback(() => {
    clearTimeout(timerRef.current)
    timerRef.current = null
    estadoRef.current = null
    cargaRef.current = null
    setConflicto(false)
  }, [])

  // Al salir del juego o de la app se sube lo que falte.
  useEffect(() => {
    const alOcultar = () => {
      if (document.visibilityState === 'hidden') subirRef.current?.()
    }
    document.addEventListener('visibilitychange', alOcultar)
    return () => {
      document.removeEventListener('visibilitychange', alOcultar)
      subirRef.current?.()
      clearTimeout(timerRef.current)
      timerRef.current = null
      cargaRef.current = null
    }
  }, [])

  return { alPedir, alCambiar, reiniciar, conflicto }
}
