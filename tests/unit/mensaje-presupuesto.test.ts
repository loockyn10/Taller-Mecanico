// Mensaje de WhatsApp del presupuesto y su presentación compartida con el PDF: datos reales, opción de precios individuales y sin líneas vacías.
import { describe, expect, it } from 'vitest';
import { desglosePresupuesto, mensajePresupuestoWhatsApp, seccionesPresupuesto, type DatosMensajePresupuesto, type ItemPresupuesto } from '../../shared/mensaje-presupuesto';
import { calcularTotales, formatoMoneda } from '../../shared/totals';
import { enlaceWhatsApp, enlaceWhatsAppSinContacto } from '../../shared/whatsapp';

const base: Omit<ItemPresupuesto, 'subtotal'>[] = [
  { tipo: 'servicio', descripcion: 'Reemplazo del kit de distribución', cantidad: 1, precio_unitario: 12000000, desc_pct: 0 },
  { tipo: 'articulo', descripcion: 'Kit de distribución original', cantidad: 1, precio_unitario: 21000000, desc_pct: 0 },
  { tipo: 'articulo', descripcion: 'Correa Poly V', cantidad: 2, precio_unitario: 3500000, desc_pct: 10 },
  { tipo: 'articulo', descripcion: 'Líquido refrigerante ñandú', cantidad: 3.5, precio_unitario: 800000, desc_pct: 0 },
  { tipo: 'libre', descripcion: 'Limpieza del circuito', cantidad: 1, precio_unitario: 500000, desc_pct: 0 },
];
const params = { desc_global_pct: 5, iva_pct: 21, recargo_pct: 10 };
const calc = calcularTotales(base, params);
const items: ItemPresupuesto[] = base.map((i, n) => ({ ...i, subtotal: calc.subtotales[n] }));
const totales = { ...calc, ...params };
const datos: DatosMensajePresupuesto = {
  taller: 'Mecánica Sur', cliente: 'Juan Pérez', vehiculo: 'Volkswagen Amarok', patente: 'AB123CD', numero: '0042', items, totales, validez: '15/11/2026',
};

describe('mensaje de WhatsApp del presupuesto', () => {
  it('sin precios (por defecto): todos los repuestos y trabajos con cantidades, y únicamente el total', () => {
    expect(mensajePresupuestoWhatsApp(datos)).toBe(
      [
        '🔧 Mecánica Sur',
        '¡Hola, Juan Pérez! 👋\nTe compartimos el presupuesto para tu vehículo:',
        '🚗 Vehículo: Volkswagen Amarok\n🔢 Patente: AB123CD\n📋 Presupuesto: #0042',
        '🔩 REPUESTOS:\n• Kit de distribución original\n• Correa Poly V (x2)\n• Líquido refrigerante ñandú (x3,5)',
        '🛠️ TRABAJOS A REALIZAR:\n• Reemplazo del kit de distribución\n• Limpieza del circuito',
        `💰 IMPORTE TOTAL: ${formatoMoneda(calc.total)}\n📅 Validez: 15/11/2026`,
        'Si estás de acuerdo con el presupuesto o tenés alguna consulta, podés responder directamente a este mensaje.',
        '¡Muchas gracias por confiar en nosotros!',
      ].join('\n\n'),
    );
    expect(mensajePresupuestoWhatsApp({ ...datos, mostrarPrecios: false }).match(/\$/g)).toHaveLength(1);
  });

  it('con precios: importe guardado de cada línea, unitario si hay varias unidades, descuentos, subtotales y el mismo total', () => {
    const m = mensajePresupuestoWhatsApp({ ...datos, mostrarPrecios: true });
    expect(m).toContain(`• Kit de distribución original: ${formatoMoneda(21000000)}\n`);
    expect(m).toContain(`• Correa Poly V (x2): ${formatoMoneda(6300000)} (${formatoMoneda(3500000)} c/u, 10% desc.)`);
    expect(m).toContain(`• Líquido refrigerante ñandú (x3,5): ${formatoMoneda(2800000)} (${formatoMoneda(800000)} c/u)`);
    expect(m).toContain(`• Reemplazo del kit de distribución: ${formatoMoneda(12000000)}`);
    expect(m).toContain(`Subtotal repuestos: ${formatoMoneda(calc.subtotal_articulos)}\nSubtotal mano de obra: ${formatoMoneda(calc.subtotal_servicios)}\nDescuento: ${formatoMoneda(-calc.descuento)}`);
    expect(m).toContain(`IVA 21%: ${formatoMoneda(calc.iva)}\nRecargo 10%: ${formatoMoneda(calc.recargo)}`);
    expect(m).toContain(`💰 IMPORTE TOTAL: ${formatoMoneda(calc.total)}`);
  });

  it('no repite como subtotal el único grupo cuando coincide con el total', () => {
    const una = [{ tipo: 'servicio' as const, descripcion: 'Diagnóstico', cantidad: 1, precio_unitario: 100000, subtotal: 100000 }];
    const m = mensajePresupuestoWhatsApp({ numero: '1', items: una, totales: { subtotal_servicios: 100000, total: 100000 }, mostrarPrecios: true });
    expect(m).not.toContain('Subtotal');
    expect(m).not.toContain('REPUESTOS');
  });

  it('cambiar la opción no modifica los ítems ni los totales recibidos', () => {
    const copia = JSON.stringify({ items, totales });
    mensajePresupuestoWhatsApp({ ...datos, mostrarPrecios: true });
    mensajePresupuestoWhatsApp(datos);
    expect(JSON.stringify({ items, totales })).toBe(copia);
  });

  it('sin permiso para ver importes (el servidor no los envía) no aparece ninguno aunque se pida', () => {
    const sinImportes = items.map(({ tipo, descripcion, cantidad }) => ({ tipo, descripcion, cantidad }));
    const m = mensajePresupuestoWhatsApp({ ...datos, items: sinImportes, totales: {}, mostrarPrecios: true });
    expect(m).not.toContain('$');
    expect(m).not.toContain('IMPORTE');
    expect(m).toContain('• Correa Poly V (x2)');
  });

  it('no incluye observaciones ni otros datos del presupuesto que no sean los del mensaje', () => {
    const m = mensajePresupuestoWhatsApp({ ...datos, mostrarPrecios: true, ...({ observaciones: 'NOTA-PRIVADA', costo: 'COSTO-PRIVADO' } as object) });
    expect(m).not.toContain('PRIVAD');
  });

  it('un presupuesto extenso sale completo', () => {
    const muchos = Array.from({ length: 200 }, (_, n) => ({ tipo: 'articulo' as const, descripcion: `Repuesto ${n + 1}`, cantidad: 1 }));
    const m = mensajePresupuestoWhatsApp({ numero: '1', items: muchos });
    expect(m.match(/^• /gm)).toHaveLength(200);
    expect(m).toContain('• Repuesto 200');
  });

  it('omite lo inexistente sin dejar líneas vacías ni inventar datos', () => {
    const m = mensajePresupuestoWhatsApp({ taller: ' ', cliente: '', vehiculo: '', patente: null, numero: '0007', items: [], totales: null, validez: null });
    for (const x of ['🔧', 'Vehículo', 'Patente', 'Validez', 'IMPORTE', 'REPUESTOS', 'TRABAJOS']) expect(m).not.toContain(x);
    expect(m).toContain('¡Hola! 👋');
    expect(m).toContain('📋 Presupuesto: #0007');
    expect(m).not.toMatch(/\n\n\n/);
  });

  it('el nombre del taller sale del taller que corresponde', () => {
    expect(mensajePresupuestoWhatsApp({ taller: 'Taller A', numero: '1', items: [] })).toContain('🔧 Taller A');
    expect(mensajePresupuestoWhatsApp({ taller: 'Taller B', numero: '1', items: [] })).toContain('🔧 Taller B');
  });
});

describe('presentación compartida con el PDF', () => {
  it('separa repuestos de trabajos sin perder ni duplicar ítems', () => {
    const s = seccionesPresupuesto(items);
    expect(s.map((x) => x.clave)).toEqual(['repuestos', 'trabajos']);
    expect(s.flatMap((x) => x.items)).toHaveLength(items.length);
    expect(new Set(s.flatMap((x) => x.items)).size).toBe(items.length);
  });

  it('el desglose más los ajustes da exactamente el total', () => {
    expect(desglosePresupuesto(totales).reduce((a, f) => a + f.importe, 0)).toBe(calc.total);
  });
});

describe('enlace de WhatsApp', () => {
  const texto = '🔧 Taller Ñandú 👋 🚗 🔢 📋 🔩 🛠️ 💰 📅\nRevisión: $ 1.000,00 & “más” #1 + 10%';

  it('no usa wa.me (su redireccionamiento rompe los emojis) y conserva el texto exacto', () => {
    for (const href of [enlaceWhatsApp('011 5555-1234', texto)!, enlaceWhatsAppSinContacto(texto)]) {
      const u = new URL(href);
      expect(u.origin + u.pathname).toBe('https://api.whatsapp.com/send');
      expect(u.searchParams.get('text')).toBe(texto);
      expect(href).not.toContain('%EF%BF%BD');
    }
  });

  it('arma el destinatario como antes y no abre sin teléfono', () => {
    expect(new URL(enlaceWhatsApp('011 5555-1234', 'x')!).searchParams.get('phone')).toBe('5491155551234');
    expect(new URL(enlaceWhatsApp('+54 9 341 555-0000', 'x')!).searchParams.get('phone')).toBe('5493415550000');
    expect(enlaceWhatsApp(null, 'x')).toBeNull();
    expect(enlaceWhatsApp('sin número', 'x')).toBeNull();
  });
});
