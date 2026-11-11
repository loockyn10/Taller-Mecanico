// Presupuestos y conversión a orden de trabajo.
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { badRequest, body, conflict, notFound, query, zFecha, zId, zTextoOpt } from '../lib/http';
import { all, auditar, first, guard, like, SEQ_VALOR, seqIncrementar, uid, type Stmt } from '../lib/db';
import { sentenciasEnlaceInicial } from '../lib/seguimiento';
import { requirePerm, requireRW, tiene } from '../lib/auth';
import type { Sesion } from '../env';
import { validarResponsable } from '../lib/vehiculo-clientes';
import { exigirValorizado, limpiarDocumento, limpiarItems } from '../lib/privacidad';
import { fechaComercial } from '../lib/fechas';
import { resolverLista, sentenciaListaEnDocumento } from '../lib/listas';
import { COLS_TOTALES, SET_TOTALES, sentenciasItems, totales, validarItems, valoresTotales, zItem, zParametrosTotales } from '../lib/documentos';
import { ESTADOS_OT_EDITABLES, ESTADO_OT_LABEL, RELACIONES_VEHICULO, normalizarPatente, type EstadoOT, type RelacionVehiculo } from '../../shared/dominio';
import { calcularTotales } from '../../shared/totals';
import { sentenciaTareasDesdeTrabajos } from '../lib/tareas';

export const presupuestos = new Hono<AppEnv>();
presupuestos.use('*', requireRW('presupuestos.ver', 'presupuestos.gestionar'));

const zPresupuesto = zParametrosTotales.extend({
  cliente_id: zId,
  vehiculo_id: zId,
  vincular_cliente: z.boolean().nullish(),
  vinculo_relacion: z.enum(RELACIONES_VEHICULO).nullish(),
  fecha: zFecha.optional(),
  valido_hasta: zFecha.nullish(),
  lista_precio_id: zId.nullish(),
  km: z.number().int().min(0).max(5_000_000).nullish(),
  observaciones: zTextoOpt(2000),
  items: z.array(zItem).min(1, 'el presupuesto debe tener al menos un ítem').max(200),
  /** OT existente para la que se arma el presupuesto (diagnóstico → presupuesto → aprobación sobre la MISMA orden). Sólo al crearlo: el vínculo no cambia después. */
  orden_id: zId.nullish(),
});

// `orden_id` tiene dos sentidos, que se distinguen sin columnas nuevas:
//   · presupuesto independiente convertido en OT: estado «convertido» y la OT lo tiene como origen (ordenes.presupuesto_id = p.id);
//   · presupuesto creado desde una OT existente: la OT NO lo tiene como origen (`desde_orden` = 1). Nunca genera otra OT; aprobado, sus ítems se
//     incorporan a esa misma orden con una acción explícita (`/incorporar`), una sola vez (pasa a «convertido»).
const SELECT = `SELECT p.*, c.nombre AS cliente, c.telefono AS cliente_telefono, v.patente, ma.nombre AS marca, mo.nombre AS modelo,
    o.numero AS orden_numero, o.estado AS orden_estado,
    CASE WHEN p.orden_id IS NOT NULL AND (o.presupuesto_id IS NULL OR o.presupuesto_id <> p.id) THEN 1 ELSE 0 END AS desde_orden,
    CASE WHEN p.estado IN ('pendiente','aprobado') AND p.valido_hasta IS NOT NULL AND p.valido_hasta < date('now', '-3 hours') THEN 1 ELSE 0 END AS vencido
  FROM presupuestos p
  JOIN clientes c ON c.taller_id = p.taller_id AND c.id = p.cliente_id
  JOIN vehiculos v ON v.taller_id = p.taller_id AND v.id = p.vehiculo_id
  LEFT JOIN marcas ma ON ma.taller_id = v.taller_id AND ma.id = v.marca_id
  LEFT JOIN modelos mo ON mo.taller_id = v.taller_id AND mo.id = v.modelo_id
  LEFT JOIN ordenes o ON o.taller_id = p.taller_id AND o.id = p.orden_id`;

/** El cliente del presupuesto es el responsable de ESTE documento: no hace falta que esté vinculado al vehículo (y se lo puede vincular en la misma operación). */
async function validarClienteVehiculo(db: D1Database, s: Sesion, d: { cliente_id: string; vehiculo_id: string; vincular_cliente?: boolean | null; vinculo_relacion?: RelacionVehiculo | null }, clienteActual?: string) {
  if (!(await first(db, 'SELECT 1 FROM vehiculos WHERE taller_id = ? AND id = ?', s.tallerId, d.vehiculo_id))) throw badRequest('Vehículo inexistente');
  return validarResponsable(db, s, d.cliente_id, d.vehiculo_id, { vincular: d.vincular_cliente, relacion: d.vinculo_relacion }, { puedeVincular: tiene(s, 'vehiculos.editar') && tiene(s, 'clientes.ver'), conservaActual: clienteActual === d.cliente_id });
}

interface OrdenDelPresupuesto { id: string; numero: number; estado: EstadoOT; cliente_id: string; vehiculo_id: string }

/**
 * La OT a la que se vincula un presupuesto: del mismo taller (si no, «inexistente», sin revelar nada) y abierta. El presupuesto usa SIEMPRE el cliente
 * responsable de esa OT y su vehículo (no el titular actual del vehículo): cualquier otro par se rechaza.
 */
async function validarOrdenVinculada(db: D1Database, s: Sesion, ordenId: string, d: { cliente_id: string; vehiculo_id: string }, alCrear: boolean): Promise<OrdenDelPresupuesto> {
  const o = await first<OrdenDelPresupuesto>(db, 'SELECT id, numero, estado, cliente_id, vehiculo_id FROM ordenes WHERE taller_id = ? AND id = ?', s.tallerId, ordenId);
  if (!o) throw badRequest('Orden de trabajo inexistente');
  if (alCrear && (o.estado === 'entregada' || o.estado === 'cancelada')) throw conflict(`La OT #${o.numero} está ${o.estado === 'entregada' ? 'entregada' : 'cancelada'}: no se le pueden armar presupuestos nuevos`, 'orden_cerrada');
  if (o.cliente_id !== d.cliente_id || o.vehiculo_id !== d.vehiculo_id) throw badRequest(`El presupuesto de la OT #${o.numero} usa el cliente responsable y el vehículo de esa orden`);
  return o;
}

presupuestos.get('/', async (c) => {
  const s = c.get('sesion');
  const { estado, q, desde, hasta, orden_id } = query(c, z.object({ estado: z.string().optional(), q: z.string().optional(), desde: z.string().optional(), hasta: z.string().optional(), orden_id: z.string().optional() }));
  const cond = ['p.taller_id = ?'];
  const params: unknown[] = [s.tallerId];
  // Presupuestos vinculados a una OT: el que la originó (si nació de un presupuesto) y los creados desde ella.
  if (orden_id) (cond.push('p.orden_id = ?'), params.push(orden_id));
  if (estado === 'vencido') cond.push("p.estado IN ('pendiente','aprobado') AND p.valido_hasta < date('now', '-3 hours')");
  else if (estado) (cond.push('p.estado = ?'), params.push(estado));
  if (q) (cond.push('(c.nombre LIKE ? OR v.patente LIKE ? OR CAST(p.numero AS TEXT) = ?)'), params.push(like(q), like(normalizarPatente(q) || q), q.replace(/\D/g, '')));
  if (desde) (cond.push('p.fecha >= ?'), params.push(desde));
  if (hasta) (cond.push('p.fecha <= ?'), params.push(hasta));
  return c.json((await all(c.env.DB, `${SELECT} WHERE ${cond.join(' AND ')} ORDER BY p.numero DESC LIMIT 300`, ...params)).map((p) => limpiarDocumento(s, p)));
});

presupuestos.get('/:id', async (c) => {
  const s = c.get('sesion');
  const p = await first(c.env.DB, `${SELECT} WHERE p.taller_id = ? AND p.id = ?`, s.tallerId, c.req.param('id'));
  if (!p) throw notFound('Presupuesto');
  const items = await all(c.env.DB, 'SELECT * FROM presupuesto_items WHERE taller_id = ? AND presupuesto_id = ? ORDER BY orden', s.tallerId, p.id);
  return c.json({ ...limpiarDocumento(s, p), items: limpiarItems(s, items) });
});

presupuestos.post('/', async (c) => {
  const s = c.get('sesion');
  exigirValorizado(s);
  const d = await body(c, zPresupuesto);
  const orden = d.orden_id ? await validarOrdenVinculada(c.env.DB, s, d.orden_id, d, true) : null;
  const vinculo = await validarClienteVehiculo(c.env.DB, s, d);
  const items = await validarItems(c.env.DB, s.tallerId, d.items);
  const t = totales(items, d);
  const cfg = await first<{ validez_presupuesto_dias: number }>(c.env.DB, 'SELECT validez_presupuesto_dias FROM taller_config WHERE taller_id = ?', s.tallerId);
  const fecha = fechaComercial(s, d.fecha);
  const lista = await resolverLista(c.env.DB, s.tallerId, d.lista_precio_id);
  const valido = d.valido_hasta ?? new Date(Date.parse(fecha) + (cfg?.validez_presupuesto_dias ?? 15) * 86400_000).toISOString().slice(0, 10);
  const id = uid();
  await c.env.DB.batch([
    ...seqIncrementar(c.env.DB, s.tallerId, 'presupuesto'),
    c.env.DB.prepare(
      `INSERT INTO presupuestos (id, taller_id, numero, cliente_id, vehiculo_id, fecha, valido_hasta, km, observaciones, orden_id, created_by, ${COLS_TOTALES})
       VALUES (?, ?, ${SEQ_VALOR}, ?, ?, ?, ?, ?, ?, ?, ?, ${COLS_TOTALES.split(',').map(() => '?').join(',')})`,
    ).bind(id, s.tallerId, s.tallerId, 'presupuesto', d.cliente_id, d.vehiculo_id, fecha, valido, d.km ?? null, d.observaciones, orden?.id ?? null, s.usuarioId, ...valoresTotales(d, t)),
    ...sentenciasItems(c.env.DB, 'presupuesto_items', 'presupuesto_id', s.tallerId, id, items, t.subtotales),
    ...(lista ? [sentenciaListaEnDocumento(c.env.DB, 'presupuestos', s.tallerId, id, lista)] : []),
    // La OT no puede haberse cerrado entre la validación y el alta.
    ...(orden ? [guard(c.env.DB, "(SELECT estado FROM ordenes WHERE taller_id = ? AND id = ?) IN ('entregada','cancelada')", s.tallerId, orden.id)] : []),
    auditar(c.env.DB, s.tallerId, s.usuarioId, 'presupuesto', id, 'crear', { total: t.total, ...(orden ? { orden_id: orden.id } : {}) }),
    ...vinculo,
  ]);
  return c.json(limpiarDocumento(s, (await first(c.env.DB, `${SELECT} WHERE p.taller_id = ? AND p.id = ?`, s.tallerId, id))!), 201);
});

presupuestos.put('/:id', async (c) => {
  const s = c.get('sesion');
  const id = c.req.param('id');
  exigirValorizado(s);
  const d = await body(c, zPresupuesto);
  const p = await first<{ estado: string; lista_precio_id: string | null; fecha: string; cliente_id: string; orden_id: string | null }>(c.env.DB, 'SELECT estado, lista_precio_id, fecha, cliente_id, orden_id FROM presupuestos WHERE taller_id = ? AND id = ?', s.tallerId, id);
  if (!p) throw notFound('Presupuesto');
  if (p.estado !== 'pendiente') throw conflict('Solo se pueden editar presupuestos pendientes');
  // Un pendiente con OT es siempre uno creado desde esa OT (los convertidos ya no son editables): el vínculo se conserva y el cliente y el vehículo son los de la OT.
  if (p.orden_id) await validarOrdenVinculada(c.env.DB, s, p.orden_id, d, false);
  // Editar sin tocar la fecha la conserva; una fecha nueva se valida como cualquier fecha comercial.
  const fechaNueva = d.fecha && d.fecha !== p.fecha ? fechaComercial(s, d.fecha) : null;
  const lista = await resolverLista(c.env.DB, s.tallerId, d.lista_precio_id, p.lista_precio_id);
  const vinculo = await validarClienteVehiculo(c.env.DB, s, d, p.cliente_id);
  const items = await validarItems(c.env.DB, s.tallerId, d.items);
  const t = totales(items, d);
  await c.env.DB.batch([
    guard(c.env.DB, "(SELECT estado FROM presupuestos WHERE taller_id = ? AND id = ?) <> 'pendiente'", s.tallerId, id),
    c.env.DB.prepare(
      `UPDATE presupuestos SET cliente_id = ?, vehiculo_id = ?, fecha = COALESCE(?, fecha), valido_hasta = ?, km = ?, observaciones = ?, ${SET_TOTALES},
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE taller_id = ? AND id = ?`,
    ).bind(d.cliente_id, d.vehiculo_id, fechaNueva, d.valido_hasta ?? null, d.km ?? null, d.observaciones, ...valoresTotales(d, t), s.tallerId, id),
    c.env.DB.prepare('DELETE FROM presupuesto_items WHERE taller_id = ? AND presupuesto_id = ?').bind(s.tallerId, id),
    ...sentenciasItems(c.env.DB, 'presupuesto_items', 'presupuesto_id', s.tallerId, id, items, t.subtotales),
    sentenciaListaEnDocumento(c.env.DB, 'presupuestos', s.tallerId, id, lista),
    auditar(c.env.DB, s.tallerId, s.usuarioId, 'presupuesto', id, 'modificar', { total: t.total }),
    ...vinculo,
  ]);
  return c.json({ ok: true });
});

const TRANSICIONES: Record<string, string[]> = {
  pendiente: ['aprobado', 'rechazado', 'anulado'],
  aprobado: ['pendiente', 'rechazado', 'anulado'],
  rechazado: ['pendiente', 'anulado'],
  convertido: [],
  anulado: [],
};

presupuestos.post('/:id/estado', async (c) => {
  const s = c.get('sesion');
  const id = c.req.param('id');
  const { estado } = await body(c, z.object({ estado: z.enum(['pendiente', 'aprobado', 'rechazado', 'anulado']) }));
  const p = await first<{ estado: string }>(c.env.DB, 'SELECT estado FROM presupuestos WHERE taller_id = ? AND id = ?', s.tallerId, id);
  if (!p) throw notFound('Presupuesto');
  if (!TRANSICIONES[p.estado]?.includes(estado)) throw conflict(`No se puede pasar de "${p.estado}" a "${estado}"`);
  await c.env.DB.batch([
    guard(c.env.DB, '(SELECT estado FROM presupuestos WHERE taller_id = ? AND id = ?) <> ?', s.tallerId, id, p.estado),
    c.env.DB.prepare("UPDATE presupuestos SET estado = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE taller_id = ? AND id = ?").bind(estado, s.tallerId, id),
    auditar(c.env.DB, s.tallerId, s.usuarioId, 'presupuesto', id, 'estado', { de: p.estado, a: estado }),
  ]);
  return c.json({ ok: true });
});

/** Convierte el presupuesto en OT copiando cliente, vehículo, ítems y condiciones. Atómico e irrepetible. */
presupuestos.post('/:id/convertir', requirePerm('ordenes.crear'), async (c) => {
  const s = c.get('sesion');
  const id = c.req.param('id');
  const d = await body(c, z.object({ mecanico_id: zId.nullish(), fecha_prometida: zFecha.nullish(), km_ingreso: z.number().int().min(0).nullish() }));
  const p = await first<Record<string, unknown> & { estado: string; vehiculo_id: string; cliente_id: string; km: number | null }>(
    c.env.DB,
    'SELECT * FROM presupuestos WHERE taller_id = ? AND id = ?',
    s.tallerId,
    id,
  );
  if (!p) throw notFound('Presupuesto');
  // Un presupuesto creado desde una OT pertenece a esa orden: aprobarlo nunca genera una segunda OT.
  if (p.orden_id && p.estado !== 'convertido') throw conflict('Este presupuesto pertenece a una orden de trabajo existente: no genera otra OT. Una vez aprobado, incorporalo a su orden.', 'presupuesto_de_orden');
  if (!['pendiente', 'aprobado'].includes(p.estado)) throw conflict(p.estado === 'convertido' ? 'El presupuesto ya fue convertido en OT' : `Un presupuesto ${p.estado} no se puede convertir`);
  if (d.mecanico_id && !(await first(c.env.DB, 'SELECT 1 FROM mecanicos WHERE taller_id = ? AND id = ?', s.tallerId, d.mecanico_id))) throw badRequest('Mecánico inexistente');
  const veh = await first<{ km_actual: number }>(c.env.DB, 'SELECT km_actual FROM vehiculos WHERE taller_id = ? AND id = ?', s.tallerId, p.vehiculo_id);
  const km = d.km_ingreso ?? p.km ?? null;
  if (km != null && veh && km < veh.km_actual) throw badRequest(`El kilometraje no puede ser menor al último registrado (${veh.km_actual} km)`);
  const ordenId = uid();
  await c.env.DB.batch([
    guard(c.env.DB, "(SELECT estado FROM presupuestos WHERE taller_id = ? AND id = ?) NOT IN ('pendiente','aprobado')", s.tallerId, id),
    guard(c.env.DB, '(SELECT orden_id FROM presupuestos WHERE taller_id = ? AND id = ?) IS NOT NULL', s.tallerId, id),
    ...seqIncrementar(c.env.DB, s.tallerId, 'orden'),
    c.env.DB.prepare(
      `INSERT INTO ordenes (id, taller_id, numero, cliente_id, vehiculo_id, presupuesto_id, mecanico_id, km_ingreso, observaciones, fecha_ingreso, fecha_prometida, created_by, ${COLS_TOTALES})
       SELECT ?, taller_id, ${SEQ_VALOR}, cliente_id, vehiculo_id, id, ?, ?, observaciones, ?, ?, ?, ${COLS_TOTALES}
         FROM presupuestos WHERE taller_id = ? AND id = ?`,
    ).bind(ordenId, s.tallerId, 'orden', d.mecanico_id ?? null, km, new Date().toISOString(), d.fecha_prometida ?? null, s.usuarioId, s.tallerId, id),
    c.env.DB.prepare('UPDATE ordenes SET lista_precio_id = (SELECT lista_precio_id FROM presupuestos WHERE taller_id = ? AND id = ?), lista_precio_nombre = (SELECT lista_precio_nombre FROM presupuestos WHERE taller_id = ? AND id = ?) WHERE taller_id = ? AND id = ?')
      .bind(s.tallerId, id, s.tallerId, id, s.tallerId, ordenId),
    c.env.DB.prepare(
      `INSERT INTO orden_items (id, taller_id, orden_id, orden, tipo, articulo_id, servicio_id, descripcion, cantidad, precio_unitario, desc_pct, subtotal, tiempo_min)
       SELECT lower(hex(randomblob(16))), taller_id, ?, orden, tipo, articulo_id, servicio_id, descripcion, cantidad, precio_unitario, desc_pct, subtotal, tiempo_min
         FROM presupuesto_items WHERE taller_id = ? AND presupuesto_id = ?`,
    ).bind(ordenId, s.tallerId, id),
    // Cada trabajo (mano de obra) del presupuesto pasa a ser una tarea pendiente de la OT, con su tiempo estimado.
    sentenciaTareasDesdeTrabajos(c.env.DB, s.tallerId, ordenId, s.usuarioId),
    c.env.DB.prepare("INSERT INTO orden_eventos (id, taller_id, orden_id, estado_nuevo, nota, usuario_id) VALUES (?, ?, ?, 'recibida', ?, ?)")
      .bind(uid(), s.tallerId, ordenId, `Generada desde presupuesto #${p.numero}`, s.usuarioId),
    c.env.DB.prepare("UPDATE presupuestos SET estado = 'convertido', orden_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE taller_id = ? AND id = ?")
      .bind(ordenId, s.tallerId, id),
    ...(km != null ? [c.env.DB.prepare('UPDATE vehiculos SET km_actual = MAX(km_actual, ?) WHERE taller_id = ? AND id = ?').bind(km, s.tallerId, p.vehiculo_id)] : []),
    // Vincula el turno asociado al presupuesto (si existe) con la nueva OT.
    c.env.DB.prepare("UPDATE turnos SET orden_id = ?, estado = CASE WHEN estado IN ('agendado','confirmado') THEN 'en_taller' ELSE estado END WHERE taller_id = ? AND presupuesto_id = ? AND orden_id IS NULL")
      .bind(ordenId, s.tallerId, id),
    auditar(c.env.DB, s.tallerId, s.usuarioId, 'presupuesto', id, 'convertir', { orden_id: ordenId }),
    ...sentenciasEnlaceInicial(c.env.DB, s.tallerId, ordenId, s.usuarioId),
  ]);
  const o = await first(c.env.DB, 'SELECT id, numero FROM ordenes WHERE taller_id = ? AND id = ?', s.tallerId, ordenId);
  return c.json(o, 201);
});

/**
 * Incorpora a su OT un presupuesto aprobado que se creó desde esa orden: agrega sus ítems (con los precios aprobados) a los de la OT, recalcula los
 * totales con las condiciones de la OT y crea las tareas de los trabajos nuevos. NO crea otra OT, no mueve stock (se descuenta como siempre, una vez,
 * al pasar la orden a «lista») y no genera cargos ni cobros. Es explícita e irrepetible: el presupuesto pasa a «convertido» en el mismo lote, con
 * guardas sobre el estado del presupuesto y la versión de la OT (un reintento o un doble clic no duplica ítems).
 */
presupuestos.post('/:id/incorporar', requirePerm('ordenes.modificar'), async (c) => {
  const s = c.get('sesion');
  const id = c.req.param('id');
  exigirValorizado(s);
  const p = await first<{ id: string; numero: number; estado: string; orden_id: string | null; cliente_id: string; vehiculo_id: string; desc_global_pct: number; desc_global_monto: number; recargo_pct: number }>(
    c.env.DB,
    'SELECT id, numero, estado, orden_id, cliente_id, vehiculo_id, desc_global_pct, desc_global_monto, recargo_pct FROM presupuestos WHERE taller_id = ? AND id = ?',
    s.tallerId, id,
  );
  if (!p) throw notFound('Presupuesto');
  const o = p.orden_id
    ? await first<{ id: string; numero: number; estado: EstadoOT; version: number; stock_aplicado: number; cliente_id: string; vehiculo_id: string; presupuesto_id: string | null; desc_global_pct: number; desc_global_monto: number; iva_pct: number; recargo_pct: number }>(
      c.env.DB,
      'SELECT id, numero, estado, version, stock_aplicado, cliente_id, vehiculo_id, presupuesto_id, desc_global_pct, desc_global_monto, iva_pct, recargo_pct FROM ordenes WHERE taller_id = ? AND id = ?',
      s.tallerId, p.orden_id,
    )
    : null;
  if (!o || o.presupuesto_id === p.id) throw conflict('Sólo se incorporan presupuestos creados desde una orden de trabajo existente', 'sin_orden');
  if (p.estado === 'convertido') throw conflict(`El presupuesto ya se incorporó a la OT #${o.numero}`, 'duplicado');
  if (p.estado !== 'aprobado') throw conflict('Primero el cliente tiene que aprobar el presupuesto', 'no_aprobado');
  if (!ESTADOS_OT_EDITABLES.includes(o.estado) || o.stock_aplicado) {
    throw conflict(`La OT #${o.numero} está «${ESTADO_OT_LABEL[o.estado]}»: sus ítems no se pueden modificar. Volvela a «En reparación» para incorporar el presupuesto.`, 'orden_cerrada');
  }
  if (o.cliente_id !== p.cliente_id || o.vehiculo_id !== p.vehiculo_id) throw conflict(`El cliente o el vehículo de la OT #${o.numero} cambiaron desde que se armó el presupuesto: revisalo antes de incorporarlo`, 'orden_distinta');
  const nuevos = await all<{ tipo: 'articulo' | 'servicio' | 'libre'; articulo_id: string | null; servicio_id: string | null; descripcion: string; cantidad: number; precio_unitario: number; desc_pct: number; tiempo_min: number | null }>(
    c.env.DB, 'SELECT tipo, articulo_id, servicio_id, descripcion, cantidad, precio_unitario, desc_pct, tiempo_min FROM presupuesto_items WHERE taller_id = ? AND presupuesto_id = ? ORDER BY orden', s.tallerId, p.id,
  );
  if (!nuevos.length) throw conflict('El presupuesto no tiene ítems', 'sin_items');
  const actuales = await all<{ tipo: 'articulo' | 'servicio' | 'libre'; cantidad: number; precio_unitario: number; desc_pct: number; orden: number }>(
    c.env.DB, 'SELECT tipo, cantidad, precio_unitario, desc_pct, orden FROM orden_items WHERE taller_id = ? AND orden_id = ? ORDER BY orden', s.tallerId, o.id,
  );
  // Las condiciones generales (descuento global, IVA, recargo) son las de la OT: los ítems se suman con los precios y descuentos por línea aprobados.
  const t = calcularTotales([...actuales, ...nuevos], o);
  const base = actuales.length ? Math.max(...actuales.map((i) => i.orden)) + 1 : 0;
  const stmts: Stmt[] = [
    guard(c.env.DB, "NOT EXISTS (SELECT 1 FROM presupuestos WHERE taller_id = ? AND id = ? AND estado = 'aprobado' AND orden_id = ?)", s.tallerId, p.id, o.id),
    guard(
      c.env.DB,
      `NOT EXISTS (SELECT 1 FROM ordenes WHERE taller_id = ? AND id = ? AND version = ? AND stock_aplicado = 0 AND estado IN (${ESTADOS_OT_EDITABLES.map(() => '?').join(',')}))`,
      s.tallerId, o.id, o.version, ...ESTADOS_OT_EDITABLES,
    ),
    ...nuevos.map((n, i) =>
      c.env.DB
        .prepare('INSERT INTO orden_items (id, taller_id, orden_id, orden, tipo, articulo_id, servicio_id, descripcion, cantidad, precio_unitario, desc_pct, subtotal, tiempo_min) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(uid(), s.tallerId, o.id, base + i, n.tipo, n.articulo_id, n.servicio_id, n.descripcion, n.cantidad, n.precio_unitario, n.desc_pct, t.subtotales[actuales.length + i], n.tiempo_min),
    ),
    c.env.DB
      .prepare(`UPDATE ordenes SET subtotal_articulos = ?, subtotal_servicios = ?, descuento = ?, neto = ?, iva = ?, recargo = ?, total = ?, version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE taller_id = ? AND id = ?`)
      .bind(t.subtotal_articulos, t.subtotal_servicios, t.descuento, t.neto, t.iva, t.recargo, t.total, s.tallerId, o.id),
    // Cada trabajo nuevo pasa a ser una tarea pendiente (idempotente: no repite tareas con el mismo texto).
    sentenciaTareasDesdeTrabajos(c.env.DB, s.tallerId, o.id, s.usuarioId),
    c.env.DB.prepare("UPDATE presupuestos SET estado = 'convertido', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE taller_id = ? AND id = ?").bind(s.tallerId, p.id),
    c.env.DB
      .prepare('INSERT INTO orden_notas (id, taller_id, orden_id, usuario_id, texto) VALUES (?, ?, ?, ?, ?)')
      .bind(uid(), s.tallerId, o.id, s.usuarioId, `Se incorporaron los trabajos y repuestos del presupuesto P-${String(p.numero).padStart(4, '0')} aprobado por el cliente (${nuevos.length} ${nuevos.length === 1 ? 'ítem' : 'ítems'}).`),
    auditar(c.env.DB, s.tallerId, s.usuarioId, 'presupuesto', p.id, 'incorporar', { orden_id: o.id, items: nuevos.length }),
    auditar(c.env.DB, s.tallerId, s.usuarioId, 'orden', o.id, 'incorporar_presupuesto', { presupuesto_id: p.id, total: t.total }),
  ];
  try {
    await c.env.DB.batch(stmts);
  } catch (e) {
    // Doble clic o reintento simultáneo: si el otro lote ya lo incorporó, se informa sin repetir nada.
    const ya = await first<{ estado: string }>(c.env.DB, 'SELECT estado FROM presupuestos WHERE taller_id = ? AND id = ?', s.tallerId, p.id);
    if (ya?.estado === 'convertido') throw conflict(`El presupuesto ya se incorporó a la OT #${o.numero}`, 'duplicado');
    throw e;
  }
  return c.json({ ok: true, orden_id: o.id, orden_numero: o.numero, agregados: nuevos.length, descuento_presupuesto: p.desc_global_pct > 0 || p.desc_global_monto > 0 || p.recargo_pct > 0 });
});
