import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'

const sincronizarFn = httpsCallable(functions, 'economiaSincronizar')
const saldoFn = httpsCallable(functions, 'economiaSaldo')

/** Mensajes que manda el puente del juego llevan esta fuente. */
export const FUENTE_JUEGO = 'gu-juego'
export const FUENTE_APP = 'gu-app'

export async function sincronizarEconomia(reporte) {
  const { data } = await sincronizarFn({
    dispositivo: reporte.dispositivo,
    seq: reporte.seq,
    escena: reporte.escena,
    estado: reporte.estado,
    base: reporte.base === true,
  })
  return data?.saldo || null
}

export async function obtenerSaldo() {
  const { data } = await saldoFn({})
  return data?.saldo || null
}

/**
 * Servicios de la pantalla "Canjea tus recompensas" del juego (campo ServicioId en GDevelop)
 * y a dónde llevan dentro de la app.
 */
export const SERVICIOS_CANJE = {
  tienda: { nombre: 'Tienda', ruta: '/tienda' },
  academia: { nombre: 'Academia', ruta: '/academia' },
  consultas_personalizadas: { nombre: 'Consultas Personalizadas', ruta: '/', state: { openConsulta: true } },
  tarot: { nombre: 'Tarot', ruta: '/tarot' },
  horoscopo: { nombre: 'Horóscopo', ruta: '/horoscopo' },
  numerologia: { nombre: 'Numerología', ruta: '/numerologia' },
  carta_astral: { nombre: 'Carta Astral', ruta: '/carta-astral' },
  registros_akashicos: { nombre: 'Registros Akáshicos', ruta: '/registros-akashicos' },
  armonizaciones_energeticas: { nombre: 'Armonizaciones Energéticas', ruta: '/', state: { openConsulta: true } },
  meditaciones_guiadas: { nombre: 'Meditaciones Guiadas', ruta: '/rituales' },
  rituales: { nombre: 'Rituales', ruta: '/rituales' },
  membresia_premium: { nombre: 'Membresía Premium', ruta: '/planes' },
}
