// Reabrir una orden entregada por error: permiso propio, motivo obligatorio, confirmación, vuelve a «En reparación» conservando todo, repone el stock una sola vez
// (y no lo duplica al dejarla otra vez lista), registra quién/cuándo/por qué, y NUNCA anula cobros, comprobantes ni movimientos financieros: los bloquea y explica qué resolver.
import { beforeAll, describe, expect, it } from 'vitest';
import { Api, idem, nuevoPersonal, nuevoTaller } from './cliente';
import { PUERTO } from './global-setup';

const BASE = `http://127.0.0.1:${PUERTO}`;
let ipN = 0;
const publico = async (token: string) => {
  const r = await fetch(`${BASE}/api/seguimiento/${token}`, { headers: { 'cf-connecting-ip': `10.251.${Math.floor(++ipN / 250)}.${(ipN % 250) + 1}` } });
  const texto = await r.text();
  return { status: r.status, texto, json: JSON.parse(texto) };
};

let T: Awaited<ReturnType<typeof nuevoTaller>>;
let api: Api;
const d: Record<string, any> = {};

const art = async (id: string) => (await api.get(`/api/articulos/${id}`)).body;
const estado = (api2: Api, id: string, e: string, extra: any = {}) => api2.post(`/api/ordenes/${id}/estado`, { estado: e, ...extra });
let patente = 0;

/** OT con un repuesto (2 u.) y un trabajo, llevada hasta «Entregada». */
async function otEntregada(opciones: { cliente?: any; entregar?: boolean } = {}) {
  const cliente = opciones.cliente ?? d.cliente;
  const veh = (await api.post('/api/vehiculos', { cliente_id: cliente.id, patente: `RE${String(++patente).padStart(3, '0')}XX` })).body;
  const ot = (
    await api.post('/api/ordenes', {
      cliente_id: cliente.id,
      vehiculo_id: veh.id,
      falla_reportada: 'Ruido en el tren delantero',
      items: [
        { tipo: 'articulo', articulo_id: d.filtro.id, descripcion: 'Filtro de aceite', cantidad: 2, precio_unitario: 20000 },
        { tipo: 'libre', descripcion: 'Mano de obra', cantidad: 1, precio_unitario: 50000 },
      ],
    })
  ).body;
  expect((await estado(api, ot.id, 'en_reparacion')).status).toBe(200);
  expect((await estado(api, ot.id, 'lista')).status).toBe(200);
  if (opciones.entregar !== false) expect((await estado(api, ot.id, 'entregada', { nota: 'Retiró el cliente' })).status).toBe(200);
  return { ot, veh, cliente };
}
const detalle = async (id: string) => (await api.get(`/api/ordenes/${id}`)).body;
const reabrir = (id: string, extra: any = {}, quien: Api = api) => quien.post(`/api/ordenes/${id}/reabrir`, { motivo: 'Se marcó como entregada por error', confirmar: true, ...extra });

beforeAll(async () => {
  T = await nuevoTaller('Taller Reapertura', 10);
  api = T.api;
  d.recepcion = await nuevoPersonal(api, 'recepcion');
  d.mecanico = await nuevoPersonal(api, 'mecanico');
  d.admin = await nuevoPersonal(api, 'administrador');
  d.cliente = (await api.post('/api/clientes', { nombre: 'Cliente Reapertura', telefono: '341 555-0101' })).body;
  d.cliente2 = (await api.post('/api/clientes', { nombre: 'Cliente Dos', telefono: '341 555-0202' })).body;
  d.filtro = (await api.post('/api/articulos', { nombre: 'Filtro de aceite', codigo: 'FA-R', costo: 10000, precio: 20000, stock_inicial: 10 })).body;
});

describe('quién puede reabrir y qué exige', () => {
  it('el cambio de estado común no saca a una OT de «Entregada»: hay que usar «Reabrir orden»', async () => {
    const { ot } = await otEntregada();
    d.ot1 = ot;
    for (const e of ['lista', 'en_reparacion', 'diagnostico', 'cancelada']) {
      const r = await estado(api, ot.id, e);
      expect(r.status, e).toBe(409);
    }
    expect((await estado(api, ot.id, 'en_reparacion')).body.error.code).toBe('usar_reabrir');
    expect((await detalle(ot.id)).estado).toBe('entregada');
  });

  it('exige el permiso propio: recepción (que sí modifica órdenes) y el mecánico no pueden, ni consultar ni reabrir', async () => {
    const o1 = d.ot1;
    for (const quien of [d.recepcion.api, d.mecanico.api]) {
      expect((await quien.post(`/api/ordenes/${o1.id}/reabrir`, { motivo: 'Me equivoqué al entregar', confirmar: true })).status).toBe(403);
      expect((await quien.get(`/api/ordenes/${o1.id}/reapertura`)).status).toBe(403);
    }
    const perms = (await d.recepcion.api.get('/api/auth/me')).body.permisos as string[];
    expect(perms).toContain('ordenes.modificar');
    expect(perms).not.toContain('ordenes.reabrir');
    expect((await detalle(o1.id)).estado).toBe('entregada');
    expect((await detalle(o1.id)).eventos.at(-1).estado_nuevo).toBe('entregada');
  });

  it('se puede otorgar el permiso a una persona concreta (con su dependencia) y el administrador lo trae de plantilla', async () => {
    const adm = (await d.admin.api.get('/api/auth/me')).body;
    expect(adm.permisos).toContain('ordenes.reabrir');
    const nueva = await nuevoPersonal(api, 'recepcion');
    const r = await api.put(`/api/taller/usuarios/${nueva.id}/permisos`, { permisos: [...(await nueva.api.get('/api/auth/me')).body.permisos, 'ordenes.reabrir'] });
    expect(r.status).toBe(200);
    expect((await nueva.api.get('/api/auth/me')).body.permisos).toContain('ordenes.reabrir');
  });

  it('pide motivo y confirmación explícita', async () => {
    const id = d.ot1.id;
    expect((await api.post(`/api/ordenes/${id}/reabrir`, { confirmar: true })).status).toBe(400);
    expect((await api.post(`/api/ordenes/${id}/reabrir`, { motivo: '   ', confirmar: true })).status).toBe(400);
    expect((await api.post(`/api/ordenes/${id}/reabrir`, { motivo: 'ok', confirmar: true })).status).toBe(400);
    expect((await api.post(`/api/ordenes/${id}/reabrir`, { motivo: 'Entrega registrada por error' })).status).toBe(400);
    expect((await api.post(`/api/ordenes/${id}/reabrir`, { motivo: 'Entrega registrada por error', confirmar: false })).status).toBe(400);
    expect((await detalle(id)).estado).toBe('entregada');
  });

  it('sólo reabre órdenes entregadas y respeta el taller', async () => {
    const { ot } = await otEntregada({ entregar: false });
    const r = await reabrir(ot.id);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('no_entregada');
    const otro = await nuevoTaller('Otro Taller Reapertura');
    expect((await reabrir(d.ot1.id, {}, otro.api)).status).toBe(404);
    expect((await otro.api.get(`/api/ordenes/${d.ot1.id}/reapertura`)).status).toBe(404);
    expect((await detalle(d.ot1.id)).estado).toBe('entregada');
  });
});

describe('reapertura sin operaciones comerciales', () => {
  it('antes de confirmar informa lo que va a pasar: stock, seguimiento y entrega firmada', async () => {
    const r = await api.get(`/api/ordenes/${d.ot1.id}/reapertura`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ puede: true, bloqueos: [] });
    const claves = r.body.avisos.map((a: any) => a.codigo);
    expect(claves).toContain('stock');
    expect(claves).toContain('seguimiento');
    expect(r.body.avisos.find((a: any) => a.codigo === 'stock').detalle).toContain('2 unidad(es) de 1 artículo(s)');
  });

  it('vuelve a «En reparación», conserva todo, repone el stock una sola vez y deja quién, cuándo y por qué', async () => {
    const antes = await detalle(d.ot1.id);
    expect(antes.stock_aplicado).toBe(1);
    const stock0 = (await art(d.filtro.id)).stock;
    d.stock0 = stock0;

    const r = await reabrir(d.ot1.id, { motivo: '  El vehículo sigue en el taller: falta cambiar la rótula  ' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ ok: true, estado: 'en_reparacion', stock: 'repuesto' });

    const o = await detalle(d.ot1.id);
    expect(o).toMatchObject({ estado: 'en_reparacion', stock_aplicado: 0, cliente_id: antes.cliente_id, vehiculo_id: antes.vehiculo_id, falla_reportada: antes.falla_reportada, total: antes.total });
    expect(o.fecha_entregada).toBeNull();
    expect(o.items.map((i: any) => [i.descripcion, i.cantidad, i.precio_unitario])).toEqual(antes.items.map((i: any) => [i.descripcion, i.cantidad, i.precio_unitario]));
    expect((await art(d.filtro.id)).stock).toBe(stock0 + 2);

    // Historial: la transición queda con el motivo, quien la hizo y la hora; los eventos anteriores no se tocan.
    expect(o.eventos.map((e: any) => e.estado_nuevo)).toEqual(['recibida', 'en_reparacion', 'lista', 'entregada', 'en_reparacion']);
    const ev = o.eventos.at(-1);
    expect(ev).toMatchObject({ estado_anterior: 'entregada', estado_nuevo: 'en_reparacion' });
    expect(ev.nota).toBe('Reapertura de orden entregada. Motivo: El vehículo sigue en el taller: falta cambiar la rótula');
    expect(ev.usuario).toBeTruthy();
    expect(Date.now() - Date.parse(ev.created_at)).toBeLessThan(120_000);
    const aud = (await api.get('/api/taller/auditoria')).body.find((a: any) => a.entidad_id === d.ot1.id && a.accion === 'reabrir');
    expect(aud).toBeTruthy();
    expect(JSON.parse(aud.detalle)).toMatchObject({ motivo: 'El vehículo sigue en el taller: falta cambiar la rótula', desde: 'entregada', hacia: 'en_reparacion', stock: 'repuesto' });
  });

  it('un segundo envío (doble clic o reintento) no repone dos veces ni duplica el historial', async () => {
    const stock = (await art(d.filtro.id)).stock;
    const rs = await Promise.all([1, 2, 3].map(() => reabrir(d.ot1.id)));
    expect(rs.every((r) => r.status === 409)).toBe(true);
    expect((await art(d.filtro.id)).stock).toBe(stock);
    expect((await detalle(d.ot1.id)).eventos.filter((e: any) => e.estado_anterior === 'entregada')).toHaveLength(1);
  });

  it('al volver a dejarla lista se descuenta una sola vez (aun con solicitudes simultáneas) y al entregarla no se descuenta de nuevo', async () => {
    const rs = await Promise.all([1, 2, 3].map(() => estado(api, d.ot1.id, 'lista')));
    expect(rs.filter((r) => r.status === 200 && r.body.stock === 'descontado')).toHaveLength(1);
    expect((await art(d.filtro.id)).stock).toBe(d.stock0);
    expect((await estado(api, d.ot1.id, 'entregada')).status).toBe(200);
    expect((await art(d.filtro.id)).stock).toBe(d.stock0);
    const mov = (await art(d.filtro.id)).movimientos.filter((m: any) => m.origen_id === d.ot1.id || m.notas?.includes(`OT #${d.ot1.numero}`));
    // Un ciclo de consumo al listar, su reverso al reabrir y un segundo consumo (clave distinta por ciclo): nunca dos consumos del mismo ciclo.
    expect(mov.filter((m: any) => m.tipo === 'consumo_ot')).toHaveLength(2);
    expect(mov.filter((m: any) => m.tipo === 'reverso_ot')).toHaveLength(1);
  });

  it('mientras está reabierta se puede seguir editando y trabajando, y se puede reabrir otra vez si hizo falta', async () => {
    expect((await reabrir(d.ot1.id, { motivo: 'Segunda corrección de la misma OT' })).status).toBe(200);
    const o = await detalle(d.ot1.id);
    const r = await api.put(`/api/ordenes/${o.id}`, { ...o, items: o.items, version: o.version });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await detalle(d.ot1.id)).eventos.filter((e: any) => e.estado_anterior === 'entregada')).toHaveLength(2);
    expect((await estado(api, d.ot1.id, 'lista')).body.stock).toBe('descontado');
    expect((await art(d.filtro.id)).stock).toBe(d.stock0);
  });
});

describe('seguimiento público, anticipos y contabilidad', () => {
  it('el cliente ve que se retomó la reparación, sin el motivo ni la nota interna', async () => {
    const { ot } = await otEntregada();
    const seg = (await api.get(`/api/ordenes/${ot.id}/seguimiento`)).body;
    const token = seg.url.split('/seguimiento/')[1];
    expect((await publico(token)).json.estado).toMatchObject({ clave: 'entregada', cerrado: true });
    expect((await reabrir(ot.id, { motivo: 'MOTIVO-INTERNO-RESERVADO se entregó por error' })).status).toBe(200);
    const p = await publico(token);
    expect(p.json.estado).toMatchObject({ clave: 'en_reparacion', cerrado: false });
    expect(p.json.historial[0].titulo).toBe('Se retomó la reparación');
    expect(p.texto).not.toContain('MOTIVO-INTERNO-RESERVADO');
    expect(p.texto).not.toContain('Reapertura de orden');
  });

  it('los anticipos de la OT quedan como estaban', async () => {
    const { ot, cliente } = await otEntregada({ entregar: false });
    const a = (await api.post('/api/anticipos', { cliente_id: cliente.id, orden_id: ot.id, medios: [{ medio: 'efectivo', importe: 30000 }], idem_key: idem() })).body;
    expect((await estado(api, ot.id, 'entregada')).status).toBe(200);
    const aviso = (await api.get(`/api/ordenes/${ot.id}/reapertura`)).body;
    expect(aviso.puede).toBe(true);
    expect(aviso.avisos.map((x: any) => x.codigo)).toContain('anticipos');
    expect((await reabrir(ot.id)).status).toBe(200);
    expect((await api.get(`/api/anticipos/${a.id}`)).body).toMatchObject({ estado: 'registrado', total: 30000, credito_aplicado: 0, devuelto: 0, disponible: 30000 });
  });

  it('no genera asientos contables ni mueve los controles (sin comprobante no hay nada que contabilizar)', async () => {
    expect((await api.post('/api/contabilidad/activar', {})).status).toBe(200);
    const periodo = `desde=${new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10)}&hasta=${new Date(Date.now() + 86400_000).toISOString().slice(0, 10)}`;
    const asientos = async () => (await api.get(`/api/contabilidad/diario?${periodo}&limite=500&estado=todos`)).body.asientos.length;
    const { ot } = await otEntregada();
    const antes = await asientos();
    expect((await reabrir(ot.id)).status).toBe(200);
    expect(await asientos()).toBe(antes);
    expect((await api.get('/api/cuentas-corrientes/verificar')).body).toMatchObject({ ok: true });
  });
});

describe('bloqueos por operaciones comerciales: no se anula nada solo', () => {
  it('con comprobante vigente no se reabre: explica qué resolver y deja stock, comprobante y estado intactos', async () => {
    const { ot, cliente } = await otEntregada();
    const v = (await api.post(`/api/ordenes/${ot.id}/comprobante`, { condicion: 'cuenta_corriente' })).body;
    const stock = (await art(d.filtro.id)).stock;

    const rev = (await api.get(`/api/ordenes/${ot.id}/reapertura`)).body;
    expect(rev.puede).toBe(false);
    expect(rev.bloqueos).toHaveLength(1);
    expect(rev.bloqueos[0]).toMatchObject({ codigo: 'comprobante_vigente' });
    expect(rev.bloqueos[0].titulo).toContain(`#${v.numero}`);
    expect(rev.bloqueos[0].pasos.join(' ')).toContain('Anular el comprobante interno');

    const r = await reabrir(ot.id);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('reapertura_bloqueada');
    expect(r.body.error.message).toContain(`#${v.numero}`);
    expect(r.body.error.details.bloqueos[0].codigo).toBe('comprobante_vigente');

    expect((await detalle(ot.id)).estado).toBe('entregada');
    expect((await art(d.filtro.id)).stock).toBe(stock);
    expect((await api.get(`/api/ventas/${v.id}`)).body).toMatchObject({ estado: 'emitida', total: v.total });
    expect((await detalle(ot.id)).eventos.filter((e: any) => e.estado_anterior === 'entregada')).toHaveLength(0);
    d.bloqueada = { ot, cliente, venta: v };
  });

  it('con cobros aplicados indica anularlos primero; el cobro sigue vigente y el saldo no cambia', async () => {
    const { ot, cliente, venta } = d.bloqueada;
    const cobro = (await api.post('/api/cobros', { cliente_id: cliente.id, medios: [{ medio: 'efectivo', importe: venta.total }], aplicaciones: [{ venta_id: venta.id, importe: venta.total }], idem_key: idem() })).body;
    const rev = (await api.get(`/api/ordenes/${ot.id}/reapertura`)).body;
    expect(rev.puede).toBe(false);
    expect(rev.bloqueos[0].pasos.join(' ')).toContain('Anular los cobros aplicados');
    expect(rev.bloqueos[0].pasos.join(' ')).toContain('$ ');

    expect((await reabrir(ot.id)).status).toBe(409);
    const v = (await api.get(`/api/ventas/${venta.id}`)).body;
    expect(v).toMatchObject({ estado: 'emitida', cobrado: venta.total, saldo: 0 });
    expect(v.cobros.every((c: any) => c.estado !== 'anulado')).toBe(true);
    d.bloqueada.cobro = cobro;
  });

  it('quien no ve ventas no recibe importes en el bloqueo', async () => {
    const { ot } = d.bloqueada;
    const sinVentas = await nuevoPersonal(api, 'recepcion');
    await api.put(`/api/taller/usuarios/${sinVentas.id}/permisos`, { permisos: [...(await sinVentas.api.get('/api/auth/me')).body.permisos.filter((p: string) => p !== 'ventas.ver'), 'ordenes.reabrir'] });
    const rev = await sinVentas.api.get(`/api/ordenes/${ot.id}/reapertura`);
    expect(rev.status).toBe(200);
    expect(JSON.stringify(rev.body)).not.toContain('$ ');
  });

  it('resuelto lo comercial por quien corresponde (cobro → comprobante), la reapertura se hace sin tocar nada más', async () => {
    const { ot, venta, cobro } = d.bloqueada;
    expect((await api.post(`/api/cobros/${cobro.id}/anular`, { motivo: 'Entrega registrada por error' })).status).toBe(200);
    expect((await reabrir(ot.id)).status).toBe(409); // el comprobante sigue vigente
    expect((await api.post(`/api/ventas/${venta.id}/anular`, { motivo: 'Entrega registrada por error' })).status).toBe(200);
    expect((await api.get(`/api/ordenes/${ot.id}/reapertura`)).body).toMatchObject({ puede: true, bloqueos: [] });
    const r = await reabrir(ot.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.stock).toBe('repuesto');
    expect((await detalle(ot.id)).estado).toBe('en_reparacion');
    // El comprobante anulado y el cobro anulado se conservan como están (no se borran ni se reviven).
    expect((await api.get(`/api/ventas/${venta.id}`)).body.estado).toBe('anulada');
  });
});
