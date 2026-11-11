// Sprint 27: presupuestos creados desde una OT existente (vínculo, aprobación sin segunda OT, incorporación explícita e idempotente),
// alta rápida de artículos desde la OT (sin stock ficticio) y dato del portal de pago para el aviso de «lista para retirar».
import { beforeAll, describe, expect, it } from 'vitest';
import { Api, consultaLocal, idem, nuevoPersonal, nuevoTaller } from './cliente';

let T: Awaited<ReturnType<typeof nuevoTaller>>;
let OTRO: Awaited<ReturnType<typeof nuevoTaller>>;
let api: Api;
const d: Record<string, any> = {};

const ot = async (id: string) => (await api.get(`/api/ordenes/${id}`)).body;
const contarOT = async () => (await consultaLocal<{ n: number }>(`SELECT COUNT(*) AS n FROM ordenes WHERE taller_id = '${T.tallerId}'`))[0].n;
const presu = (extra: Record<string, unknown> = {}) => ({
  cliente_id: d.responsable.id,
  vehiculo_id: d.vehiculo.id,
  orden_id: d.ot.id,
  items: [
    { tipo: 'servicio', servicio_id: d.servicio.id, descripcion: 'Cambio de embrague', cantidad: 1, precio_unitario: 150000, tiempo_min: 180 },
    { tipo: 'articulo', articulo_id: d.kit.id, descripcion: 'Kit de embrague', cantidad: 1, precio_unitario: 90000 },
  ],
  ...extra,
});

beforeAll(async () => {
  T = await nuevoTaller('Taller Presupuesto OT', 6);
  OTRO = await nuevoTaller('Otro Taller Presupuesto OT', 2);
  api = T.api;
  d.mecanico = await nuevoPersonal(api, 'mecanico');
  d.recepcion = await nuevoPersonal(api, 'recepcion');
  // El vehículo es de un titular, pero la OT la trae otra persona: el presupuesto usa el cliente responsable de la OT.
  d.titular = (await api.post('/api/clientes', { nombre: 'Titular del Auto', telefono: '1100000000' })).body;
  d.responsable = (await api.post('/api/clientes', { nombre: 'Martín Mellit', telefono: '1155554444' })).body;
  d.vehiculo = (await api.post('/api/vehiculos', { cliente_id: d.titular.id, patente: 'OTP123' })).body;
  d.servicio = (await api.post('/api/servicios', { nombre: 'Cambio de embrague', precio: 150000 })).body;
  d.kit = (await api.post('/api/articulos', { nombre: 'Kit de embrague', costo: 50000, precio: 90000, stock_inicial: 2 })).body;
  d.ot = (await api.post('/api/ordenes', { cliente_id: d.responsable.id, vehiculo_id: d.vehiculo.id, falla_reportada: 'Patina el embrague', items: [{ tipo: 'libre', descripcion: 'Diagnóstico', cantidad: 1, precio_unitario: 20000 }] })).body;
  d.otAjena = (await OTRO.api.post('/api/ordenes', {
    cliente_id: (await OTRO.api.post('/api/clientes', { nombre: 'Ajeno' })).body.id,
    vehiculo_id: (await OTRO.api.post('/api/vehiculos', { patente: 'AJE999' })).body.id,
  })).body;
});

describe('presupuesto creado desde una OT', () => {
  it('se crea vinculado a la OT, con su cliente responsable y su vehículo', async () => {
    const r = await api.post('/api/presupuestos', presu());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ orden_id: d.ot.id, cliente_id: d.responsable.id, vehiculo_id: d.vehiculo.id, estado: 'pendiente', desde_orden: 1, orden_numero: d.ot.numero });
    d.p1 = r.body;
    // No copia nada de la OT: sólo los ítems cargados en el presupuesto.
    expect((await api.get(`/api/presupuestos/${d.p1.id}`)).body.items).toHaveLength(2);
  });

  it('rechaza otro cliente (aunque sea el titular del vehículo) u otro vehículo', async () => {
    expect((await api.post('/api/presupuestos', presu({ cliente_id: d.titular.id }))).status).toBe(400);
    const otro = (await api.post('/api/vehiculos', { patente: 'OTR456' })).body;
    expect((await api.post('/api/presupuestos', presu({ vehiculo_id: otro.id }))).status).toBe(400);
  });

  it('aislamiento: no se puede vincular la OT de otro taller (ni verla en sus presupuestos)', async () => {
    const r = await api.post('/api/presupuestos', presu({ orden_id: d.otAjena.id }));
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/inexistente/i);
    expect((await OTRO.api.get(`/api/presupuestos?orden_id=${d.ot.id}`)).body).toEqual([]);
  });

  it('una OT puede tener varios presupuestos y se listan con número, fecha, importe y estado', async () => {
    d.p2 = (await api.post('/api/presupuestos', presu({ items: [{ tipo: 'libre', descripcion: 'Rectificar volante', cantidad: 1, precio_unitario: 40000 }] }))).body;
    const l = (await api.get(`/api/presupuestos?orden_id=${d.ot.id}`)).body;
    expect(l.map((p: any) => p.id).sort()).toEqual([d.p1.id, d.p2.id].sort());
    for (const p of l) expect(p).toMatchObject({ numero: expect.any(Number), fecha: expect.any(String), total: expect.any(Number), estado: 'pendiente', desde_orden: 1 });
  });

  it('el mecánico no puede crear presupuestos', async () => {
    expect((await d.mecanico.api.post('/api/presupuestos', presu())).status).toBe(403);
  });

  it('editarlo conserva el vínculo y no permite cambiar el cliente', async () => {
    expect((await api.put(`/api/presupuestos/${d.p2.id}`, presu({ cliente_id: d.titular.id, items: [{ tipo: 'libre', descripcion: 'Rectificar volante', cantidad: 1, precio_unitario: 45000 }] }))).status).toBe(400);
    expect((await api.put(`/api/presupuestos/${d.p2.id}`, presu({ orden_id: undefined, items: [{ tipo: 'libre', descripcion: 'Rectificar volante', cantidad: 1, precio_unitario: 45000 }] }))).status).toBe(200);
    expect((await api.get(`/api/presupuestos/${d.p2.id}`)).body).toMatchObject({ orden_id: d.ot.id, total: 45000 });
  });

  it('aprobado no crea otra OT: «convertir» se rechaza', async () => {
    const antes = await contarOT();
    expect((await api.post(`/api/presupuestos/${d.p1.id}/estado`, { estado: 'aprobado' })).status).toBe(200);
    const r = await api.post(`/api/presupuestos/${d.p1.id}/convertir`, {});
    expect(r.status).toBe(409);
    expect(await contarOT()).toBe(antes);
    expect((await api.get(`/api/presupuestos/${d.p1.id}`)).body.estado).toBe('aprobado');
  });

  it('incorporarlo a la OT exige permiso para modificar órdenes', async () => {
    expect((await d.mecanico.api.post(`/api/presupuestos/${d.p1.id}/incorporar`)).status).toBe(403);
  });

  it('un pendiente no se incorpora; con la OT lista tampoco', async () => {
    expect((await api.post(`/api/presupuestos/${d.p2.id}/incorporar`)).status).toBe(409);
  });

  it('incorporar agrega sus ítems a la MISMA OT una sola vez, sin mover stock ni generar cargos', async () => {
    const antes = await ot(d.ot.id);
    const movsAntes = (await api.get(`/api/stock/movimientos?articulo_id=${d.kit.id}`)).body.length;
    const r = await api.post(`/api/presupuestos/${d.p1.id}/incorporar`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ orden_id: d.ot.id, agregados: 2 });
    const o = await ot(d.ot.id);
    expect(o.items).toHaveLength(antes.items.length + 2);
    expect(o.total).toBe(antes.total + 150000 + 90000);
    expect(o.version).toBe(antes.version + 1);
    expect(o.tareas.some((t: any) => t.descripcion === 'Cambio de embrague' && t.tiempo_estimado_min === 180)).toBe(true);
    expect((await api.get(`/api/presupuestos/${d.p1.id}`)).body.estado).toBe('convertido');
    // Reintento / doble clic: nada se repite.
    expect((await api.post(`/api/presupuestos/${d.p1.id}/incorporar`)).status).toBe(409);
    const o2 = await ot(d.ot.id);
    expect(o2.items).toHaveLength(o.items.length);
    expect(o2.total).toBe(o.total);
    expect(o2.tareas.filter((t: any) => t.descripcion === 'Cambio de embrague')).toHaveLength(1);
    // Sin movimientos de stock, sin comprobantes ni cobros.
    expect((await api.get(`/api/stock/movimientos?articulo_id=${d.kit.id}`)).body.length).toBe(movsAntes);
    expect((await consultaLocal<{ n: number }>(`SELECT COUNT(*) AS n FROM ventas WHERE taller_id = '${T.tallerId}'`))[0].n).toBe(0);
    expect((await consultaLocal<{ n: number }>(`SELECT COUNT(*) AS n FROM cobros WHERE taller_id = '${T.tallerId}'`))[0].n).toBe(0);
    // Sigue vinculado y se ve como incorporado.
    const l = (await api.get(`/api/presupuestos?orden_id=${d.ot.id}`)).body;
    expect(l.find((p: any) => p.id === d.p1.id)).toMatchObject({ estado: 'convertido', desde_orden: 1 });
  });

  it('el stock se descuenta una sola vez, al pasar la OT a «lista», como siempre', async () => {
    expect((await api.post(`/api/ordenes/${d.ot.id}/estado`, { estado: 'lista' })).status).toBe(200);
    expect((await api.get(`/api/articulos/${d.kit.id}`)).body.stock).toBe(1);
    // Con la OT lista no se incorporan más presupuestos (habría que volverla a «En reparación»).
    expect((await api.post(`/api/presupuestos/${d.p2.id}/estado`, { estado: 'aprobado' })).status).toBe(200);
    const r = await api.post(`/api/presupuestos/${d.p2.id}/incorporar`);
    expect(r.status).toBe(409);
    expect((await api.get('/api/inventario/verificar')).body.diferencias).toEqual([]);
    expect((await api.post(`/api/ordenes/${d.ot.id}/estado`, { estado: 'en_reparacion' })).status).toBe(200);
  });

  it('rechazar un presupuesto de la OT no cancela ni modifica la orden', async () => {
    const antes = await ot(d.ot.id);
    expect((await api.post(`/api/presupuestos/${d.p2.id}/estado`, { estado: 'rechazado' })).status).toBe(200);
    const o = await ot(d.ot.id);
    expect(o.estado).toBe(antes.estado);
    expect(o.total).toBe(antes.total);
    expect(o.items).toHaveLength(antes.items.length);
  });

  it('el anticipo de un presupuesto de la OT queda también vinculado a la orden (sin duplicarse)', async () => {
    const p3 = (await api.post('/api/presupuestos', presu({ items: [{ tipo: 'libre', descripcion: 'Cambio de crapodina', cantidad: 1, precio_unitario: 30000 }] }))).body;
    const a = await api.post('/api/anticipos', { cliente_id: d.responsable.id, presupuesto_id: p3.id, medios: [{ medio: 'efectivo', importe: 10000 }], idem_key: idem() });
    expect(a.status).toBe(201);
    const deOrden = (await api.get(`/api/anticipos?orden_id=${d.ot.id}`)).body;
    expect(deOrden.filter((x: any) => x.id === a.body.id)).toHaveLength(1);
    expect((await api.get(`/api/anticipos?presupuesto_id=${p3.id}`)).body.map((x: any) => x.id)).toEqual([a.body.id]);
  });

  it('no se arman presupuestos para una OT cancelada', async () => {
    const o = (await api.post('/api/ordenes', { cliente_id: d.responsable.id, vehiculo_id: d.vehiculo.id })).body;
    expect((await api.post(`/api/ordenes/${o.id}/estado`, { estado: 'cancelada' })).status).toBe(200);
    expect((await api.post('/api/presupuestos', presu({ orden_id: o.id }))).status).toBe(409);
  });
});

describe('el circuito de presupuestos independientes no cambia', () => {
  it('se convierte en una OT nueva, que figura como vinculada pero no «desde la OT»', async () => {
    const p = (await api.post('/api/presupuestos', { cliente_id: d.titular.id, vehiculo_id: d.vehiculo.id, items: [{ tipo: 'libre', descripcion: 'Alineación', cantidad: 1, precio_unitario: 25000 }] })).body;
    expect(p).toMatchObject({ orden_id: null, desde_orden: 0 });
    const antes = await contarOT();
    const r = await api.post(`/api/presupuestos/${p.id}/convertir`, {});
    expect(r.status).toBe(201);
    expect(await contarOT()).toBe(antes + 1);
    expect((await api.post(`/api/presupuestos/${p.id}/convertir`, {})).status).toBe(409);
    expect(await contarOT()).toBe(antes + 1);
    const l = (await api.get(`/api/presupuestos?orden_id=${r.body.id}`)).body;
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ id: p.id, estado: 'convertido', desde_orden: 0 });
    // El presupuesto que originó la OT no se «incorpora» a ella.
    expect((await api.post(`/api/presupuestos/${p.id}/incorporar`)).status).toBe(409);
  });
});

describe('alta rápida de artículos desde la OT', () => {
  it('el artículo se crea sin stock ni movimientos y se puede cargar en la OT', async () => {
    const r = await api.post('/api/articulos', { nombre: 'Bomba de embrague', costo: 20000, precio: 38000, stock_inicial: 0 });
    expect(r.status).toBe(201);
    expect((await api.get(`/api/stock/movimientos?articulo_id=${r.body.id}`)).body).toEqual([]);
    const o = await ot(d.ot.id);
    const items = o.items.map((i: any) => ({ tipo: i.tipo, articulo_id: i.articulo_id, servicio_id: i.servicio_id, descripcion: i.descripcion, cantidad: i.cantidad, precio_unitario: i.precio_unitario, desc_pct: i.desc_pct, tiempo_min: i.tiempo_min }));
    const put = await api.put(`/api/ordenes/${o.id}`, { cliente_id: o.cliente_id, vehiculo_id: o.vehiculo_id, version: o.version, items: [...items, { tipo: 'articulo', articulo_id: r.body.id, descripcion: 'Bomba de embrague', cantidad: 1, precio_unitario: 38000 }] });
    expect(put.status).toBe(200);
    expect((await api.get(`/api/stock/movimientos?articulo_id=${r.body.id}`)).body).toEqual([]);
    expect((await api.get(`/api/articulos/${r.body.id}`)).body.stock).toBe(0);
  });

  it('quien no puede crear artículos recibe 403 (también recepción, que sí carga OT)', async () => {
    expect((await d.mecanico.api.post('/api/articulos', { nombre: 'Intruso OT', stock_inicial: 0 })).status).toBe(403);
    const rec = await d.recepcion.api.post('/api/articulos', { nombre: 'Intruso recepción', stock_inicial: 0 });
    // Recepción puede o no tener «catalogo.editar» según su plantilla: el servidor decide igual que el botón.
    const me = (await d.recepcion.api.get('/api/auth/me')).body;
    expect(rec.status).toBe(me.permisos.includes('catalogo.editar') ? 201 : 403);
  });
});

describe('aviso de vehículo listo: lo que muestra el portal', () => {
  it('el seguimiento informa la situación del pago del portal, sin importes', async () => {
    const s = (await api.get(`/api/ordenes/${d.ot.id}/seguimiento`)).body;
    expect(s.pago_portal).toBe('sin_importe');
    expect(s.url).toMatch(/\/seguimiento\//);
    expect(JSON.stringify(s)).not.toMatch(/"total"|"pendiente":\d/);
    // Leerlo no crea ni cambia tokens.
    const s2 = (await api.get(`/api/ordenes/${d.ot.id}/seguimiento`)).body;
    expect(s2.url).toBe(s.url);
    expect((await consultaLocal<{ n: number }>(`SELECT COUNT(*) AS n FROM seguimiento_enlaces WHERE taller_id = '${T.tallerId}' AND orden_id = '${d.ot.id}'`))[0].n).toBe(1);
  });

  it('con el importe informado, el portal pasa a mostrar importe y formas de pago', async () => {
    expect((await api.post(`/api/ordenes/${d.ot.id}/pago-cliente/importe`, { informar: true })).status).toBe(200);
    expect((await api.get(`/api/ordenes/${d.ot.id}/seguimiento`)).body.pago_portal).toBe('pendiente');
  });

  it('con el seguimiento desactivado no se entrega enlace (y nada lo reactiva)', async () => {
    expect((await api.post(`/api/ordenes/${d.ot.id}/seguimiento/desactivar`)).status).toBe(200);
    const s = (await api.get(`/api/ordenes/${d.ot.id}/seguimiento`)).body;
    expect(s).toMatchObject({ activo: false, url: null });
    expect((await api.get(`/api/ordenes/${d.ot.id}/seguimiento`)).body.activo).toBe(false);
  });
});
