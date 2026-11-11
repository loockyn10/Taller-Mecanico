// Sprint 27: mensaje de WhatsApp de un turno de la agenda.
import { describe, expect, it } from 'vitest';
import { diaYFechaTurno, mensajeTurnoWhatsApp, trabajosDelMotivo } from '../../shared/mensaje-turno';

describe('mensaje de WhatsApp del turno', () => {
  it('con datos completos sigue la estructura pedida', () => {
    const m = mensajeTurnoWhatsApp({ fecha: '2026-11-11', hora: '08:00', cliente: 'Martín Mellit', vehiculo: 'Peugeot 208', motivo: 'Falla en aceleración.\nLuz tablero: falla mecánica.', taller: 'Mecánica Sur' });
    expect(m).toBe(
      [
        '🔧 TURNO AGENDADO',
        '📅 Miércoles 11/11',
        '🕗 Hora: 08:00 hs',
        '👤 Cliente: Martín Mellit',
        '🚗 Vehículo: Peugeot 208',
        '🛠️ Trabajo solicitado:',
        '• Falla en aceleración.',
        '• Luz tablero: falla mecánica.',
        '',
        'Mecánica Sur',
      ].join('\n'),
    );
  });

  it('sin campos opcionales no deja líneas vacías ni inventa datos', () => {
    const m = mensajeTurnoWhatsApp({ fecha: '2026-11-15', hora: '10:30', cliente: 'Ana', vehiculo: '', motivo: null, taller: null });
    expect(m).toBe(['🔧 TURNO AGENDADO', '📅 Domingo 15/11', '🕗 Hora: 10:30 hs', '👤 Cliente: Ana'].join('\n'));
    expect(m).not.toMatch(/undefined|null|Vehículo|Trabajo/);
  });

  it('un solo trabajo va sin viñeta; viñetas escritas a mano y renglones vacíos se normalizan', () => {
    expect(mensajeTurnoWhatsApp({ fecha: '2026-11-11', motivo: 'Service 10.000 km' })).toContain('🛠️ Trabajo solicitado:\nService 10.000 km');
    expect(trabajosDelMotivo('- Frenos\r\n\n* Tren delantero\n• Luces  ')).toEqual(['Frenos', 'Tren delantero', 'Luces']);
  });

  it('día de la semana correcto, sin depender de la zona horaria de quien lo genera', () => {
    expect(diaYFechaTurno('2026-11-11')).toBe('Miércoles 11/11');
    expect(diaYFechaTurno('2026-11-16')).toBe('Lunes 16/11');
    expect(diaYFechaTurno('2027-01-01')).toBe('Viernes 01/01');
    expect(diaYFechaTurno('mal')).toBe('');
  });

  it('no incluye precios, notas ni teléfonos (no los recibe)', () => {
    const m = mensajeTurnoWhatsApp({ fecha: '2026-11-11', hora: '08:00', cliente: 'Martín', motivo: 'Frenos', ...({ notas: 'cobrar seña', telefono: '1155' } as object) });
    expect(m).not.toMatch(/seña|1155|\$/);
  });
});
