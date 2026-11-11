// Mensaje de WhatsApp de la orden: datos reales, enlace sólo cuando existe y nada de lo que falta.
import { describe, expect, it } from 'vitest';
import { mensajeListoWhatsApp, mensajeOrdenWhatsApp } from '../../shared/mensaje-ingreso';

const URL = 'https://taller.example/seguimiento/abc';

describe('mensaje de WhatsApp de la orden', () => {
  it('lleva el nombre, el vehículo, la patente, el número, el taller y el enlace', () => {
    const m = mensajeOrdenWhatsApp({ cliente: 'Juan', vehiculo: 'Volkswagen Amarok', patente: 'AB123CD', numero: 148, taller: 'Mecánica Sur', url: URL });
    expect(m).toBe(
      [
        'Hola, Juan.',
        'Te informamos que tu vehículo Volkswagen Amarok, patente AB123CD, ingresó correctamente a nuestro taller, Mecánica Sur.',
        'Orden de trabajo N.º 0148.',
        `Podés consultar el estado de la reparación en cualquier momento desde el siguiente enlace:\n${URL}`,
        'Muchas gracias.',
      ].join('\n\n'),
    );
  });

  it('sin enlace (seguimiento desactivado o sin permiso) no promete un enlace', () => {
    const m = mensajeOrdenWhatsApp({ cliente: 'Juan', patente: 'AB123CD', numero: 7, url: null });
    expect(m).not.toContain('enlace');
    expect(m).not.toContain('http');
  });

  it('no muestra datos inexistentes: sin nombre, marca, modelo ni taller', () => {
    const m = mensajeOrdenWhatsApp({ cliente: ' ', vehiculo: '', patente: 'AB123CD', numero: 7, taller: null, url: URL });
    expect(m).toContain('Hola.');
    expect(m).toContain('tu vehículo, patente AB123CD, ingresó correctamente a nuestro taller.');
    expect(m).not.toMatch(/undefined|null|, \./);
  });

});

describe('aviso de vehículo listo para retirar', () => {
  const datos = { taller: 'Taller Norte', cliente: 'Ana Pérez', vehiculo: 'Fiat Cronos', patente: 'XY999ZZ', url: URL };

  it('con importe confirmado promete importe y formas de pago', () => {
    expect(mensajeListoWhatsApp({ ...datos, pago: 'pendiente' })).toBe(
      [
        '🔧 Taller Norte',
        '¡Hola, Ana Pérez! 👋\nTu vehículo ya se encuentra reparado y disponible para ser retirado.',
        '🚗 Vehículo: Fiat Cronos',
        `Podés consultar la información de tu reparación, el importe total y las formas de pago disponibles en el siguiente enlace:\n🔗 ${URL}`,
        '¡Muchas gracias por confiar en nosotros!',
      ].join('\n\n'),
    );
  });

  it('sólo promete lo que el portal muestra', () => {
    const sin = mensajeListoWhatsApp({ ...datos, pago: 'sin_importe' });
    expect(sin).toContain('Podés consultar la información de tu reparación en el siguiente enlace');
    expect(sin).not.toMatch(/importe|formas de pago/);
    const saldado = mensajeListoWhatsApp({ ...datos, pago: 'saldado' });
    expect(saldado).toContain('la información de tu reparación y el importe total en');
    expect(saldado).not.toContain('formas de pago');
  });

  it('sin enlace activo no menciona ningún enlace', () => {
    const m = mensajeListoWhatsApp({ ...datos, url: null, pago: 'pendiente' });
    expect(m).not.toMatch(/enlace|http|🔗/);
  });

  it('con datos faltantes no inventa nada', () => {
    const m = mensajeListoWhatsApp({ taller: '', cliente: ' ', vehiculo: '', patente: 'AB123CD', url: null });
    expect(m.startsWith('¡Hola! 👋')).toBe(true);
    expect(m).toContain('🚗 Patente: AB123CD');
    expect(m).not.toMatch(/undefined|null|🔧/);
    expect(mensajeListoWhatsApp({ cliente: 'Ana' })).not.toContain('🚗');
  });
});
