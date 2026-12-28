import { SERVICIOS_CANJE } from '../lib/economia'

/**
 * Panel que se abre ENCIMA del juego cuando tocan un botón de
 * "Canjea tus recompensas". El juego sigue vivo debajo (no se pierde progreso).
 *
 * Fase 1: muestra el saldo real del servidor y lleva a la sección.
 * Fase 3: aquí aparecerán las ofertas canjeables de ese servicio.
 */
export default function CanjePanel({ servicioId, saldo, onCerrar, onIrASeccion }) {
  const servicio = SERVICIOS_CANJE[servicioId] || { nombre: 'este servicio' }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={`Canjear en ${servicio.nombre}`}
    >
      <div
        className="w-full max-w-md rounded-t-3xl border border-[#fbbf24]/40 bg-[#1a1030] px-5 pt-5 text-purple-100 shadow-2xl sm:rounded-3xl"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1.25rem)' }}
      >
        <p className="text-xs uppercase tracking-widest text-[#fbbf24]/80">Canjea tus recompensas</p>
        <h2 className="mt-1 text-xl font-bold text-[#fbbf24]">{servicio.nombre}</h2>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <Saldo etiqueta="Plumas" valor={saldo?.plumas} />
          <Saldo etiqueta="Reliquias" valor={saldo?.reliquias} />
          <Saldo etiqueta="Deseos" valor={saldo?.deseos} />
        </div>

        <p className="mt-4 text-sm leading-relaxed text-purple-200">
          Tus recompensas ya quedan guardadas en tu cuenta. Muy pronto podrás cambiarlas aquí por
          descuentos y beneficios en {servicio.nombre}.
        </p>

        <div className="mt-5 flex flex-col gap-2">
          {servicio.ruta && (
            <button
              type="button"
              onClick={onIrASeccion}
              className="w-full rounded-full bg-[#fbbf24] px-4 py-3 font-semibold text-[#1a1030]"
            >
              Ir a {servicio.nombre}
            </button>
          )}
          <button
            type="button"
            onClick={onCerrar}
            className="w-full rounded-full border border-[#fbbf24]/50 px-4 py-3 font-semibold text-[#fbbf24]"
          >
            Volver al juego
          </button>
        </div>
      </div>
    </div>
  )
}

function Saldo({ etiqueta, valor }) {
  return (
    <div className="rounded-2xl border border-[#fbbf24]/30 bg-[#2a1850] px-2 py-3">
      <p className="text-[11px] uppercase tracking-wide text-purple-300">{etiqueta}</p>
      <p className="text-2xl font-bold text-[#fbbf24]">{valor ?? '…'}</p>
    </div>
  )
}
