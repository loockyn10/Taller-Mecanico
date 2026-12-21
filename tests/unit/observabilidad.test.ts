import { describe, expect, it } from 'vitest';
import { limpiarMensaje, normalizarRuta } from '../../worker/lib/observabilidad';

describe('errores del Worker sin datos personales', () => {
  it('agrupa rutas quitando ids y números', () => {
    expect(normalizarRuta('/api/ventas/8f3c2a1e-1234-4abc-9def-0123456789ab/anular')).toBe('/api/ventas/:id/anular');
    expect(normalizarRuta('/api/clientes/123')).toBe('/api/clientes/:n');
    expect(normalizarRuta('/api/contabilidad/asientos/abcdefghijklmnopqrstuvwxyz0123/registrar')).toBe('/api/contabilidad/asientos/:id/registrar');
  });

  it('el mensaje no conserva correos, números largos ni valores entre comillas', () => {
    const m = limpiarMensaje("D1_ERROR: UNIQUE constraint failed: clientes.email = 'juan.perez@correo.com' documento 20123456789 \"Juan Pérez\"");
    expect(m).not.toContain('juan.perez@correo.com');
    expect(m).not.toContain('20123456789');
    expect(m).not.toContain('Juan Pérez');
    expect(m).toContain('UNIQUE constraint failed');
    expect(limpiarMensaje('x'.repeat(1000)).length).toBeLessThanOrEqual(300);
  });
});

describe('base de datos no disponible (incidente D1 del 21/12/2026)', () => {
  it('reconoce el límite diario agotado y las caídas de D1, pero no los errores de SQL', async () => {
    const { baseNoDisponible } = await import('../../worker/lib/observabilidad');
    expect(baseNoDisponible(new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit."))).toBe(true);
    expect(baseNoDisponible(new Error('D1_ERROR: D1 DB is overloaded. Too many requests queued.'))).toBe(true);
    expect(baseNoDisponible(new Error('D1_ERROR: Network connection lost.'))).toBe(true);
    expect(baseNoDisponible(new Error('D1_ERROR: UNIQUE constraint failed: clientes.email: SQLITE_CONSTRAINT'))).toBe(false);
    expect(baseNoDisponible(new Error('D1_ERROR: near "LIMIT": syntax error: SQLITE_ERROR'))).toBe(false);
    expect(baseNoDisponible(new Error('Credenciales inválidas'))).toBe(false);
  });
});
