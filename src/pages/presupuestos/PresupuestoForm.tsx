import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { hoyISO, numero, sumarDias } from '@/lib/format';
import { Aviso, Boton, Campo, Cargando, Dato, Encabezado, ErrorCaja, Input, Tarjeta, Textarea, useToast } from '@/components/ui';
import { ClienteVehiculo, valorClienteVehiculoVacio, vinculoParaApi, type ValorClienteVehiculo } from '@/components/ClienteVehiculo';
import { SelectorLista, useListaPorDefecto } from '@/components/SelectorLista';
import { EditorItems, itemsDesdeApi, itemsParaApi, paramsVacios, useDefectosEnParams, type ItemUI, type ParamsUI } from '@/components/EditorItems';

export function PresupuestoForm() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { puede } = useAuth();
  const [sp] = useSearchParams();
  const { data: cfg } = useQuery({ queryKey: ['config'], queryFn: () => api.get('/taller/config') });
  const { data: existente, isLoading } = useQuery({ queryKey: ['presupuesto', id], queryFn: () => api.get(`/presupuestos/${id}`), enabled: !!id });
  const [cv, setCv] = useState<ValorClienteVehiculo>(valorClienteVehiculoVacio);
  const { cliente, vehiculoId } = cv;
  const [km, setKm] = useState('');
  const [fecha, setFecha] = useState(hoyISO());
  const [valido, setValido] = useState('');
  const [obs, setObs] = useState('');
  const [items, setItems] = useState<ItemUI[]>([]);
  const [params, setParams] = useState<ParamsUI>(paramsVacios());
  const [lista, setLista] = useState<string | null>(null);
  // Presupuesto para una OT existente («Crear presupuesto» desde la orden): cliente responsable y vehículo de esa OT, fijos; nada de sus ítems se copia.
  const ordenParam = !id ? sp.get('orden') : null;
  const { data: ordenOrigen, error: errorOrden, isLoading: cargandoOrden } = useQuery({ queryKey: ['orden', ordenParam], queryFn: () => api.get<any>(`/ordenes/${ordenParam}`), enabled: !!ordenParam });
  const desdeOrden = !!ordenParam || !!existente?.desde_orden;
  useListaPorDefecto(!id, lista, setLista);
  useDefectosEnParams(!id && !ordenParam, setParams);
  useEffect(() => {
    if (!ordenOrigen) return;
    const o = ordenOrigen;
    setCv({ cliente: { id: o.cliente_id, codigo: o.cliente_codigo ?? 0, nombre: o.cliente, telefono: o.cliente_telefono }, vehiculoId: o.vehiculo_id, vincular: false, relacion: '' });
    setKm(o.km_ingreso != null ? String(o.km_ingreso) : '');
    // Datos técnicos de la OT como punto de partida de las observaciones (editables antes de guardar).
    setObs(o.diagnostico ? `Diagnóstico: ${o.diagnostico}` : o.falla_reportada ? `Falla reportada: ${o.falla_reportada}` : '');
    if (o.lista_precio_id) setLista(o.lista_precio_id);
    // Mismas condiciones de IVA y recargo que la OT: al incorporarlo, los ítems se suman con las condiciones de la orden.
    setParams((p) => ({ ...p, iva_pct: o.iva_pct ?? p.iva_pct, recargo_pct: o.recargo_pct ?? p.recargo_pct }));
  }, [ordenOrigen]);

  // Precarga desde un mantenimiento pendiente o la ficha de un vehículo: cliente, vehículo y la operación a presupuestar.
  useEffect(() => {
    if (id) return;
    const cId = sp.get('cliente');
    const vId = sp.get('vehiculo');
    const sId = sp.get('servicio');
    if (cId) api.get(`/clientes/${cId}`).then((c) => setCv((a) => ({ ...a, cliente: c }))).catch(() => undefined);
    if (vId) {
      setCv((a) => ({ ...a, vehiculoId: vId }));
      if (sId) {
        api.get<any[]>(`/servicios?vehiculo_id=${vId}`).then((lista) => {
          const sv = lista.find((x) => x.id === sId);
          if (sv) setItems((prev) => (prev.length ? prev : [{ key: Math.random().toString(36).slice(2), tipo: 'servicio', servicio_id: sv.id, descripcion: sv.nombre, cantidad: 1, precio_unitario: sv.precio, desc_pct: 0, tiempo_min: sv.tiempo_efectivo_min ?? null }]));
        }).catch(() => undefined);
      }
    }
    if (sp.get('motivo')) setObs(sp.get('motivo')!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (cfg && !id && !valido) setValido(sumarDias(hoyISO(), cfg.config.validez_presupuesto_dias));
  }, [cfg, id, valido]);
  useEffect(() => {
    if (!existente) return;
    setCv({ cliente: { id: existente.cliente_id, codigo: 0, nombre: existente.cliente, telefono: existente.cliente_telefono }, vehiculoId: existente.vehiculo_id, vincular: false, relacion: '' });
    setKm(existente.km != null ? String(existente.km) : '');
    setFecha(existente.fecha);
    setValido(existente.valido_hasta ?? '');
    setObs(existente.observaciones ?? '');
    setLista(existente.lista_precio_id ?? null);
    setItems(itemsDesdeApi(existente.items));
    setParams({ desc_global_pct: existente.desc_global_pct, desc_global_monto: existente.desc_global_monto, iva_pct: existente.iva_pct, recargo_pct: existente.recargo_pct });
  }, [existente]);

  const m = useMutation({
    mutationFn: () => {
      const datos = { cliente_id: cliente!.id, vehiculo_id: vehiculoId, ...vinculoParaApi(cv), km: km ? Number(km) : null, fecha, valido_hasta: valido || null, observaciones: obs, lista_precio_id: lista, items: itemsParaApi(items), ...params, ...(ordenParam ? { orden_id: ordenParam } : {}) };
      return id ? api.put(`/presupuestos/${id}`, datos).then(() => ({ id })) : api.post('/presupuestos', datos);
    },
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['presupuestos'] });
      qc.invalidateQueries({ queryKey: ['presupuesto'] });
      if (ordenParam) qc.invalidateQueries({ queryKey: ['orden', ordenParam] });
      toast.ok(id ? 'Presupuesto actualizado' : 'Presupuesto creado');
      nav(`/presupuestos/${p.id}`, { replace: true });
    },
    onError: toast.error,
  });

  if ((id && isLoading) || (ordenParam && cargandoOrden)) return <Cargando />;
  if (ordenParam && errorOrden) return <ErrorCaja error={errorOrden} />;
  if (ordenOrigen && (ordenOrigen.estado === 'entregada' || ordenOrigen.estado === 'cancelada')) return <Aviso tono="ambar">La OT #{numero(ordenOrigen.numero)} está cerrada: no se le pueden armar presupuestos nuevos.</Aviso>;
  const otNumero = ordenOrigen?.numero ?? existente?.orden_numero;
  const otId = ordenParam ?? existente?.orden_id;
  if (existente && existente.estado !== 'pendiente') {
    return <p className="text-sm">Solo se pueden editar presupuestos pendientes.</p>;
  }

  return (
    <>
      <Encabezado titulo={id ? `Editar presupuesto P-${String(existente?.numero ?? '').padStart(4, '0')}` : ordenOrigen ? `Nuevo presupuesto para la OT #${numero(ordenOrigen.numero)}` : 'Nuevo presupuesto'} volver />
      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          {desdeOrden ? (
            <Tarjeta titulo="Vehículo y cliente" subtitulo="Los de la orden de trabajo: el presupuesto queda vinculado a ella">
              <Aviso className="mb-4">
                Presupuesto para la <Link className="font-semibold underline" to={`/ordenes/${otId}`}>OT #{numero(otNumero)}</Link>. Si el cliente lo aprueba no se crea otra orden: sus trabajos y repuestos se incorporan a esa misma OT.
              </Aviso>
              <dl className="grid gap-4 sm:grid-cols-2">
                <Dato etiqueta="Cliente responsable de la OT">{ordenOrigen?.cliente ?? existente?.cliente}</Dato>
                <Dato etiqueta="Vehículo">{[ordenOrigen?.patente ?? existente?.patente, ordenOrigen?.marca ?? existente?.marca, ordenOrigen?.modelo ?? existente?.modelo].filter(Boolean).join(' · ')}</Dato>
              </dl>
            </Tarjeta>
          ) : (
            <Tarjeta titulo="Vehículo y cliente" subtitulo="El presupuesto conserva su propio cliente responsable">
              <ClienteVehiculo valor={cv} onCambio={setCv} onVehiculo={(v) => v && !km && setKm(String(v.km_actual || ''))} />
            </Tarjeta>
          )}
          <Tarjeta titulo="Detalle">
            <div className="mb-4"><SelectorLista valor={lista} onCambio={setLista} items={items} onItems={setItems} nombreActual={existente?.lista_precio_nombre} /></div>
            <EditorItems
              items={items} onItems={setItems} params={params} onParams={setParams} listaId={lista} vehiculoId={vehiculoId}
              altaArticulo={puede('catalogo.editar') ? { nota: 'Se crea sin stock y sin movimientos: el stock entra por compras o movimientos.' } : undefined}
            />
          </Tarjeta>
        </div>
        <div className="space-y-5">
          <Tarjeta titulo="Condiciones">
            <div className="space-y-3">
              <Campo label="Fecha"><Input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></Campo>
              <Campo label="Válido hasta"><Input type="date" value={valido} onChange={(e) => setValido(e.target.value)} /></Campo>
              <Campo label="Kilometraje"><Input value={km} onChange={(e) => setKm(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Campo>
              <Campo label="Observaciones para el cliente"><Textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={4} /></Campo>
            </div>
          </Tarjeta>
          <div className="flex gap-2">
            <Boton className="flex-1" onClick={() => nav(-1)}>Cancelar</Boton>
            <Boton className="flex-1" variante="primario" disabled={!cliente || !vehiculoId || !items.length} cargando={m.isPending} onClick={() => m.mutate()}>Guardar</Boton>
          </div>
        </div>
      </div>
    </>
  );
}
