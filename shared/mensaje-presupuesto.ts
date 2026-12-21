// Presentación de un presupuesto para el cliente: la usan el PDF (vista de impresión) y el mensaje de WhatsApp, para que respeten la misma
// opción «Mostrar precios individuales». Acá no se calcula nada: los importes son los que guardó y devolvió el servidor. Sólo usa datos que
// existen: lo que falta (cliente, vehículo, patente, validez, importe) simplemente no aparece, sin dejar líneas vacías.
import { formatoCantidad, formatoMoneda, type TipoItem } from './totals';

export interface ItemPresupuesto {
  tipo: TipoItem;
  descripcion: string;
  cantidad: number;
  /** Ausentes si la persona no puede ver importes (el servidor no los envía). */
  precio_unitario?: number | null;
  desc_pct?: number | null;
  subtotal?: number | null;
}

export interface TotalesPresupuesto {
  subtotal_articulos?: number | null;
  subtotal_servicios?: number | null;
  descuento?: number | null;
  iva?: number | null;
  iva_pct?: number | null;
  recargo?: number | null;
  recargo_pct?: number | null;
  total?: number | null;
}

export interface DatosMensajePresupuesto {
  taller?: string | null;
  cliente?: string | null;
  /** Marca y modelo, ya unidos (p. ej. «Volkswagen Amarok»). */
  vehiculo?: string | null;
  patente?: string | null;
  /** Número ya formateado (p. ej. «0042»). */
  numero: string;
  items: ItemPresupuesto[];
  /** Cabecera del presupuesto; sin `total` (sin permiso) el mensaje no lleva ningún importe. */
  totales?: TotalesPresupuesto | null;
  mostrarPrecios?: boolean;
  /** Fecha de vencimiento ya formateada; sólo si el presupuesto tiene validez configurada. */
  validez?: string | null;
}

/** Repuestos (artículos) y trabajos (mano de obra y líneas libres, igual que el subtotal «Mano de obra»), en el orden cargado. Omite los grupos vacíos. */
export function seccionesPresupuesto<T extends { tipo: TipoItem }>(items: T[]) {
  return [
    { clave: 'repuestos' as const, titulo: 'Repuestos', items: items.filter((i) => i.tipo === 'articulo') },
    { clave: 'trabajos' as const, titulo: 'Trabajos a realizar', items: items.filter((i) => i.tipo !== 'articulo') },
  ].filter((s) => s.items.length > 0);
}

/** Desglose previo al total. Sólo se muestra con los precios individuales habilitados. */
export function desglosePresupuesto(t: TotalesPresupuesto) {
  const filas: { etiqueta: string; importe: number; ajuste?: boolean }[] = [
    { etiqueta: 'Repuestos', importe: t.subtotal_articulos ?? 0 },
    { etiqueta: 'Mano de obra', importe: t.subtotal_servicios ?? 0 },
  ];
  if ((t.descuento ?? 0) > 0) filas.push({ etiqueta: 'Descuento', importe: -t.descuento!, ajuste: true });
  if ((t.iva ?? 0) > 0) filas.push({ etiqueta: `IVA ${t.iva_pct}%`, importe: t.iva!, ajuste: true });
  if ((t.recargo ?? 0) > 0) filas.push({ etiqueta: `Recargo ${t.recargo_pct}%`, importe: t.recargo!, ajuste: true });
  return filas;
}

const limpio = (v?: string | null) => v?.trim() || '';

function lineaItem(i: ItemPresupuesto, conPrecios: boolean): string {
  const nombre = i.descripcion.replace(/\s+/g, ' ').trim();
  const cant = i.cantidad === 1 ? '' : ` (x${formatoCantidad(i.cantidad)})`;
  if (!conPrecios || i.subtotal == null) return `• ${nombre}${cant}`;
  const detalle = [
    i.cantidad !== 1 && i.precio_unitario != null && `${formatoMoneda(i.precio_unitario)} c/u`,
    !!i.desc_pct && `${i.desc_pct}% desc.`,
  ].filter(Boolean).join(', ');
  return `• ${nombre}${cant}: ${formatoMoneda(i.subtotal)}${detalle ? ` (${detalle})` : ''}`;
}

export function mensajePresupuestoWhatsApp(d: DatosMensajePresupuesto): string {
  const taller = limpio(d.taller);
  const cliente = limpio(d.cliente);
  const vehiculo = limpio(d.vehiculo);
  const patente = limpio(d.patente);
  const validez = limpio(d.validez);
  const total = d.totales?.total;
  const conPrecios = !!d.mostrarPrecios && total != null;

  const datos = [
    vehiculo && `🚗 Vehículo: ${vehiculo}`,
    patente && `🔢 Patente: ${patente}`,
    `📋 Presupuesto: #${d.numero}`,
  ].filter(Boolean).join('\n');

  const secciones = seccionesPresupuesto(d.items).map((s) =>
    [`${s.clave === 'repuestos' ? '🔩' : '🛠️'} ${s.titulo.toUpperCase()}:`, ...s.items.map((i) => lineaItem(i, conPrecios))].join('\n'),
  );

  // Con un único grupo y sin descuento, IVA ni recargo, el subtotal repetiría el total: no se escribe.
  const filas = conPrecios ? desglosePresupuesto(d.totales!).filter((f) => f.ajuste || f.importe !== 0) : [];
  const desglose = filas.length > 1 || filas.some((f) => f.ajuste)
    ? filas.map((f) => `${f.ajuste ? f.etiqueta : `Subtotal ${f.etiqueta.toLowerCase()}`}: ${formatoMoneda(f.importe)}`).join('\n')
    : '';

  const cierre = [
    total != null && `💰 IMPORTE TOTAL: ${formatoMoneda(total)}`,
    validez && `📅 Validez: ${validez}`,
  ].filter(Boolean).join('\n');

  return [
    taller && `🔧 ${taller}`,
    `¡Hola${cliente ? `, ${cliente}` : ''}! 👋\nTe compartimos el presupuesto para tu vehículo:`,
    datos,
    ...secciones,
    desglose,
    cierre,
    'Si estás de acuerdo con el presupuesto o tenés alguna consulta, podés responder directamente a este mensaje.',
    '¡Muchas gracias por confiar en nosotros!',
  ].filter(Boolean).join('\n\n');
}
