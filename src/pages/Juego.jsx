import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { doc, getDoc } from 'firebase/firestore'
import { db } from '../firebase'
import CanjePanel from '../components/CanjePanel'
import {
  FUENTE_APP,
  FUENTE_JUEGO,
  SERVICIOS_CANJE,
  obtenerSaldo,
  sincronizarEconomia,
} from '../lib/economia'
import { useAvanceJuego } from '../lib/useAvanceJuego'

const FALLBACK_GAME_URL = 'https://guia-espirit-juego.web.app/index.html'
const REINTENTO_MS = 15000

function origenDe(url) {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

export default function Juego() {
  const navigate = useNavigate()
  const [gameUrl, setGameUrl] = useState(null)
  const [iframeLoaded, setIframeLoaded] = useState(false)
  const [saldo, setSaldo] = useState(null)
  const [canjeServicio, setCanjeServicio] = useState(null)
  const [intento, setIntento] = useState(0)

  const iframeRef = useRef(null)
  const gameOrigin = gameUrl ? origenDe(gameUrl) : null

  // Cola de sincronización: una llamada a la vez, siempre con el reporte más reciente.
  const pendienteRef = useRef(null)
  const enCursoRef = useRef(false)
  const reintentoRef = useRef(null)

  useEffect(() => {
    let cancelled = false

    async function loadGameUrl() {
      try {
        const snap = await getDoc(doc(db, 'config', 'juego'))
        const url = snap.exists() ? snap.data()?.url : null
        const resolved = typeof url === 'string' && url.trim() ? url.trim() : FALLBACK_GAME_URL
        if (!cancelled) setGameUrl(resolved)
      } catch (error) {
        console.error('[Juego] Error leyendo config/juego:', error)
        if (!cancelled) setGameUrl(FALLBACK_GAME_URL)
      }
    }

    loadGameUrl()

    return () => {
      cancelled = true
    }
  }, [])

  const enviarAlJuego = useCallback(
    (mensaje) => {
      const win = iframeRef.current?.contentWindow
      if (!win || !gameOrigin) return
      win.postMessage({ ...mensaje, fuente: FUENTE_APP }, gameOrigin)
    },
    [gameOrigin]
  )

  const { alPedir, alCambiar, reiniciar, conflicto } = useAvanceJuego(enviarAlJuego)

  const publicarSaldo = useCallback(
    (nuevo) => {
      if (!nuevo) return
      setSaldo(nuevo)
      enviarAlJuego({ tipo: 'saldo', saldo: nuevo })
    },
    [enviarAlJuego]
  )

  const procesarCola = useCallback(async () => {
    if (enCursoRef.current) return
    enCursoRef.current = true
    try {
      while (pendienteRef.current) {
        const reporte = pendienteRef.current
        pendienteRef.current = null
        try {
          publicarSaldo(await sincronizarEconomia(reporte))
        } catch (error) {
          console.warn('[Juego] No se pudo sincronizar la economía, se reintenta:', error?.message)
          // Si no llegó uno más nuevo mientras tanto, se reintenta este.
          if (!pendienteRef.current) pendienteRef.current = reporte
          else if (reporte.base) pendienteRef.current.base = true
          clearTimeout(reintentoRef.current)
          reintentoRef.current = setTimeout(() => {
            reintentoRef.current = null
            procesarRef.current?.()
          }, REINTENTO_MS)
          break
        }
      }
    } finally {
      enCursoRef.current = false
    }
  }, [publicarSaldo])

  const procesarRef = useRef(null)
  useEffect(() => {
    procesarRef.current = procesarCola
  }, [procesarCola])

  const volver = useCallback(() => {
    if (window.history.length > 1) {
      navigate(-1)
    } else {
      navigate('/')
    }
  }, [navigate])

  // Mensajes del puente del juego.
  useEffect(() => {
    if (!gameOrigin) return undefined

    function alRecibir(evento) {
      if (evento.origin !== gameOrigin) return
      if (evento.source !== iframeRef.current?.contentWindow) return
      const datos = evento.data
      if (!datos || datos.fuente !== FUENTE_JUEGO) return

      switch (datos.tipo) {
        case 'listo':
          obtenerSaldo()
            .then(publicarSaldo)
            .catch((e) => console.warn('[Juego] No se pudo leer el saldo:', e?.message))
          break
        case 'estado':
          if (typeof datos.dispositivo === 'string' && datos.estado) {
            pendienteRef.current = {
              dispositivo: datos.dispositivo,
              seq: Number(datos.seq) || 0,
              escena: String(datos.escena || ''),
              estado: datos.estado,
              base: datos.base === true || pendienteRef.current?.base === true,
            }
            clearTimeout(reintentoRef.current)
            reintentoRef.current = null
            procesarCola()
          }
          break
        case 'pedirAvance':
          alPedir()
          break
        case 'avance':
          alCambiar(datos.datos)
          break
        case 'canje':
          if (SERVICIOS_CANJE[datos.servicio]) setCanjeServicio(datos.servicio)
          break
        case 'volver':
          volver()
          break
        default:
          break
      }
    }

    window.addEventListener('message', alRecibir)
    return () => window.removeEventListener('message', alRecibir)
  }, [gameOrigin, procesarCola, publicarSaldo, volver, alPedir, alCambiar])

  useEffect(() => () => clearTimeout(reintentoRef.current), [])

  const irASeccion = () => {
    const servicio = SERVICIOS_CANJE[canjeServicio]
    setCanjeServicio(null)
    if (servicio?.ruta) navigate(servicio.ruta, servicio.state ? { state: servicio.state } : undefined)
  }

  const recargarJuego = () => {
    reiniciar()
    setIframeLoaded(false)
    setIntento((n) => n + 1)
  }

  const mostrarLoader = !gameUrl || !iframeLoaded

  return (
    <div className="fixed inset-0 z-[60] bg-black text-purple-100">
      {gameUrl && (
        <iframe
          key={intento}
          ref={iframeRef}
          src={gameUrl}
          title="Las Aventuras del Maestro GU"
          allow="autoplay; fullscreen"
          allowFullScreen
          onLoad={() => setIframeLoaded(true)}
          className="absolute inset-0 h-full w-full border-0 bg-black"
        />
      )}

      {mostrarLoader && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#1a1a2e]">
          <div className="flex flex-col items-center gap-3 px-6 text-center">
            <div className="text-6xl animate-pulse">🔮</div>
            <p className="text-purple-200 text-sm">Preparando la aventura...</p>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={volver}
        aria-label="Volver"
        className="fixed left-3 z-20 inline-flex items-center gap-1 rounded-full border border-[#fbbf24]/50 bg-[#0f1020]/85 px-3 py-2 text-sm font-semibold text-[#fbbf24] shadow-lg backdrop-blur-md"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)' }}
      >
        <span aria-hidden="true">←</span>
        Volver
      </button>

      {conflicto && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 px-6"
          role="alertdialog"
          aria-modal="true"
          aria-label="Jugaste en otro dispositivo"
        >
          <div className="w-full max-w-sm rounded-3xl border border-[#fbbf24]/40 bg-[#1a1030] p-6 text-center">
            <h2 className="text-lg font-bold text-[#fbbf24]">Jugaste en otro dispositivo</h2>
            <p className="mt-2 text-sm text-purple-200">
              Hay un avance más reciente guardado en tu cuenta. Cárgalo para seguir desde ahí.
            </p>
            <button
              type="button"
              onClick={recargarJuego}
              className="mt-5 w-full rounded-full bg-[#fbbf24] px-4 py-3 font-semibold text-[#1a1030]"
            >
              Cargar mi avance
            </button>
          </div>
        </div>
      )}

      {canjeServicio && (
        <CanjePanel
          servicioId={canjeServicio}
          saldo={saldo}
          onCerrar={() => setCanjeServicio(null)}
          onIrASeccion={irASeccion}
        />
      )}
    </div>
  )
}
