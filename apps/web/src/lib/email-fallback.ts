/**
 * HU-175 · ADR-013 · Registra la política de respaldo de correo: solo las tiendas
 * en periodo de prueba (según la consola) envían con el remitente de la
 * plataforma mientras configuran su propio correo. Se importa por efecto desde
 * las fábricas de cliente de datos (tenant-db / machine-db).
 */
import * as db from '@merkiai/database'
import { consoleUrl } from './console-url'

// Defensivo: en pruebas con '@merkiai/database' simulado las funciones pueden no existir.
if (typeof db.setPlatformEmailFallbackPolicy === 'function' && typeof db.createTrialFallbackPolicy === 'function') {
  db.setPlatformEmailFallbackPolicy(db.createTrialFallbackPolicy({ baseUrl: consoleUrl(), secret: process.env.INTERNAL_API_SECRET }))
}
