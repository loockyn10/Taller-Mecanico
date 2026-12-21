import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check, Copy, ListPlus, MessageCircle, Pencil, Printer, Wallet, Wrench, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fecha, km, money, numero, whatsapp } from '@/lib/format';
import { Aviso, Boton, Campo, Cargando, Check as Casilla, Dato, Encabezado, ErrorCaja, Input, Modal, Select, Tarjeta, useConfirmar, useToast } from '@/components/ui';
import { EstadoPresupuestoBadge } from '@/components/estados';
import { EditorItems, itemsDesdeApi } from '@/components/EditorItems';
import { useMecanicos } from '@/components/selectores';
import { ModalAnticipo } from '@/components/Devolucion';
import { mensajePresupuestoWhatsApp } from '@shared/mensaje-presupuesto';
import { LARGO_MAXIMO_ENLACE } from '@shared/whatsapp';
import { copiar } from '@/lib/portapapeles';
import { ESTADO_ANTICIPO_LABEL, type EstadoAnticipo } from '@shared/dominio';

export function PresupuestoDetalle() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { me, puede } = useAuth();
  const { confirmar, dialogo } = useConfirmar();
  const { data: p, isLoading, error, refetch } = useQuery({ queryKey: ['presupuesto', id], queryFn: () => api.get(`/presupuestos/${id}`) });
  const { data: mecanicos = [] } = useMecanicos();
  const [convertir, setConvertir] = useState(false);
  const [anticipo, setAnticipo] = useState(false);
  const { data: anticipos = [] } = useQuery({ queryKey: ['anticipos', { presupuesto: id }], queryFn: () => api.get<any[]>(`/anticipos?presupuesto_id=${id}`), enabled: puede('ventas.ver') });
  const [mec, setMec] = useState('');
  const [prometida, setPrometida] = useState('');
  // Sólo presentación (PDF y WhatsApp): no se guarda, y cada presupuesto se abre desmarcado.
  const [conPrecios, setConPrecios] = useState(false);
  const [verMensaje, setVerMensaje] = useState(false);
  useEffect(() => {
    setConPrecios(false);
    setVerMensaje(false);
  }, [id]);

  const estado = useMutation({
    mutationFn: (e: string) => api.post(`/presupuestos/${id}/estado`, { estado: e }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['presupuesto', id] });
      qc.invalidateQueries({ queryKey: ['presupuestos'] });
      toast.ok('Estado actualizado');
    },
    onError: toast.error,
  });
  const incorporar = useMutation({
    mutationFn: () => api.post<any>(`/presupuestos/${id}/incorporar`),
    onSuccess: (r) => {
      ['presupuesto', 'presupuestos', 'orden', 'ordenes', 'dashboard'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      toast.ok(`Se incorporaron ${r.agregados} ${r.agregados === 1 ? 'ítem' : 'ítems'} a la OT #${numero(r.orden_numero)}`);
      nav(`/ordenes/${r.orden_id}`);
    },
    onError: toast.error,
  });
  const conv = useMutation({
    mutationFn: () => api.post(`/presupuestos/${id}/convertir`, { mecanico_id: mec || null, fecha_prometida: prometida || null }),
    onSuccess: (o) => {
      ['presupuesto', 'presupuestos', 'ordenes', 'dashboard', 'turnos'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      toast.ok(`OT #${numero(o.numero)} creada desde el presupuesto`);
      nav(`/ordenes/${o.id}`);
    },
    onError: toast.error,
  });

  if (isLoading) return <Cargando />;
  if (error) return <ErrorCaja error={error} reintentar={refetch} />;
  const abierto = p.estado === 'pendiente' || p.estado === 'aprobado';
  // Presupuesto creado desde una OT existente: nunca genera otra OT; aprobado, se incorpora a esa misma orden.
  const deOrden = !!p.desde_orden;
  const otEditable = ['recibida', 'diagnostico', 'en_reparacion', 'esperando_repuestos'].includes(p.orden_estado);
  const confirmarIncorporar = async () => {
    const condiciones = p.desc_global_pct > 0 || p.desc_global_monto > 0 || p.recargo_pct > 0;
    const texto = [
      `Los trabajos y repuestos de este presupuesto (${p.items.length} ${p.items.length === 1 ? 'ítem' : 'ítems'}) se agregan a la OT #${numero(p.orden_numero)} con los precios aprobados. No se crea otra orden.`,
      'Los repuestos se descuentan del stock recién al pasar la OT a «Lista para entregar», como siempre. No se genera ningún cargo ni cobro.',
      condiciones ? 'El descuento general y el recargo del presupuesto no se trasladan: la OT conserva sus propias condiciones. Revisalas después si corresponde.' : '',
      'Se hace una sola vez.',
    ].filter(Boolean).join(' ');
    if (await confirmar(`Incorporar a la OT #${numero(p.orden_numero)}`, texto)) incorporar.mutate();
  };
  // Sin permiso para ver importes el servidor no los envía: no hay precios que mostrar ni casilla.
  const hayImportes = p.total != null;
  const mostrarPrecios = hayImportes && conPrecios;
  const mensaje = mensajePresupuestoWhatsApp({
    taller: me?.taller.nombre, cliente: p.cliente, vehiculo: [p.marca, p.modelo].filter(Boolean).join(' '), patente: p.patente,
    numero: numero(p.numero), items: p.items, totales: p, mostrarPrecios, validez: p.valido_hasta ? fecha(p.valido_hasta) : null,
  });
  const enlace = whatsapp(p.cliente_telefono, mensaje);
  // Mensaje demasiado largo para precargarlo: no se recorta, se copia y se abre la conversación vacía.
  const largo = !!enlace && enlace.length > LARGO_MAXIMO_ENLACE;
  const wa = largo ? whatsapp(p.cliente_telefono, '') : enlace;
  const copiarMensaje = async () => {
    if (await copiar(mensaje)) toast.ok('Mensaje copiado');
    else {
      setVerMensaje(true);
      toast.error(new Error('No se pudo copiar solo: seleccioná el texto del mensaje y copialo a mano'));
    }
  };

  return (
    <>
      {dialogo}
      <Encabezado
        volver="/presupuestos"
        titulo={<span className="flex flex-wrap items-center gap-3">Presupuesto P-{numero(p.numero)} <EstadoPresupuestoBadge estado={p.estado} vencido={p.vencido} desdeOrden={p.desde_orden} /></span>}
        subtitulo={`${p.cliente} · ${p.patente} ${[p.marca, p.modelo].filter(Boolean).join(' ')}`}
        acciones={
          <>
            {hayImportes && <Casilla checked={conPrecios} onChange={setConPrecios} label="Mostrar precios individuales" className="items-center self-center" />}
            {wa && <a href={wa} target="_blank" rel="noreferrer" onClick={largo ? copiarMensaje : undefined}><Boton icono={<MessageCircle className="size-4" />}>WhatsApp</Boton></a>}
            <Boton icono={<Copy className="size-4" />} onClick={copiarMensaje}>Copiar mensaje</Boton>
            <Boton icono={<Printer className="size-4" />} onClick={() => window.open(`/imprimir/presupuesto/${p.id}${mostrarPrecios ? '?precios=1' : ''}`, '_blank')}>Imprimir / PDF</Boton>
            {p.estado === 'pendiente' && <Boton icono={<Pencil className="size-4" />} onClick={() => nav(`/presupuestos/${p.id}/editar`)}>Editar</Boton>}
          </>
        }
      />
      {largo && <Aviso tono="ambar" className="mb-4">El mensaje es demasiado largo para precargarlo en WhatsApp sin riesgo de que se corte. Al presionar «WhatsApp» se copia completo y se abre la conversación vacía: pegalo y revisalo antes de enviar.</Aviso>}
      {verMensaje && <pre className="mb-4 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-ctl border border-borde bg-white p-2.5 font-sans text-sm">{mensaje}</pre>}
      {p.vencido ? <Aviso tono="ambar" className="mb-4">El presupuesto venció el {fecha(p.valido_hasta)}. Revisá los precios antes de convertirlo.</Aviso> : null}
      {p.estado === 'convertido' && p.orden_id && (
        <Aviso tono="verde" className="mb-4">{deOrden ? 'Incorporado a la' : 'Convertido en'} <Link className="font-semibold underline" to={`/ordenes/${p.orden_id}`}>OT #{numero(p.orden_numero)}</Link>.</Aviso>
      )}
      {deOrden && p.estado !== 'convertido' && (
        <Aviso className="mb-4">
          Presupuesto de la <Link className="font-semibold underline" to={`/ordenes/${p.orden_id}`}>OT #{numero(p.orden_numero)}</Link>. Si el cliente lo aprueba no se crea otra orden: sus trabajos y repuestos se incorporan a esa OT.
          {p.estado === 'rechazado' && ' Rechazarlo no cancela ni modifica la OT.'}
        </Aviso>
      )}
      <div className="grid gap-5 xl:grid-cols-3">
        <Tarjeta titulo="Detalle" className="xl:col-span-2">
          <EditorItems items={itemsDesdeApi(p.items)} onItems={() => undefined} params={p} onParams={() => undefined} soloLectura />
        </Tarjeta>
        <div className="space-y-5">
          {abierto && (
            <Tarjeta titulo="Acciones">
              <div className="flex flex-col gap-2">
                {!deOrden && <Boton variante="primario" icono={<Wrench className="size-4" />} onClick={() => setConvertir(true)}>Convertir en orden de trabajo</Boton>}
                {deOrden && p.estado === 'aprobado' && puede('ordenes.modificar') && (
                  <>
                    <Boton variante="primario" icono={<ListPlus className="size-4" />} disabled={!otEditable} cargando={incorporar.isPending} onClick={confirmarIncorporar}>Incorporar a la OT #{numero(p.orden_numero)}</Boton>
                    {!otEditable && <p className="text-xs text-tenue">La OT no está en reparación: para incorporar el presupuesto, volvela a «En reparación».</p>}
                  </>
                )}
                {p.estado === 'pendiente' && <Boton variante="exito" icono={<Check className="size-4" />} cargando={estado.isPending} onClick={() => estado.mutate('aprobado')}>Marcar aprobado</Boton>}
                {p.estado === 'aprobado' && <Boton onClick={() => estado.mutate('pendiente')}>Volver a pendiente</Boton>}
                <Boton icono={<X className="size-4" />} onClick={() => estado.mutate('rechazado')}>Rechazado por el cliente</Boton>
                <Boton
                  variante="fantasma"
                  onClick={async () => {
                    if (await confirmar('Anular presupuesto', 'El presupuesto quedará anulado y no podrá convertirse.', true)) estado.mutate('anulado');
                  }}
                >
                  Anular
                </Boton>
              </div>
            </Tarjeta>
          )}
          {p.estado === 'rechazado' && <Boton className="w-full" onClick={() => estado.mutate('pendiente')}>Reabrir presupuesto</Boton>}
          {puede('ventas.ver') && p.cliente_codigo !== 0 && (anticipos.length > 0 || (abierto && puede('cobros.registrar'))) && (
            <Tarjeta titulo="Anticipos" subtitulo="Dinero entregado antes de empezar (no es una venta)" acciones={abierto && puede('cobros.registrar') && <Boton tam="sm" icono={<Wallet className="size-4" />} onClick={() => setAnticipo(true)}>Registrar anticipo</Boton>}>
              {anticipos.length === 0 ? <p className="text-sm text-tenue">Sin anticipos.</p> : (
                <ul className="divide-y divide-borde text-sm">
                  {anticipos.map((a: any) => (
                    <li key={a.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                      <span>Recibo #{numero(a.numero)} · {fecha(a.fecha)} · {ESTADO_ANTICIPO_LABEL[a.estado_uso as EstadoAnticipo]}</span>
                      <span className="tabular-nums">{money(a.total)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-tenue">{deOrden ? 'Los anticipos de este presupuesto quedan vinculados también a su OT: se aplican al comprobante de la orden.' : 'Al convertir el presupuesto en OT los anticipos siguen vinculados: se aplican al comprobante de la orden.'}</p>
            </Tarjeta>
          )}
          <Tarjeta titulo="Datos">
            <dl className="grid grid-cols-2 gap-4">
              <Dato etiqueta="Fecha">{fecha(p.fecha)}</Dato>
              <Dato etiqueta="Válido hasta">{fecha(p.valido_hasta)}</Dato>
              <Dato etiqueta="Cliente"><Link to={`/clientes/${p.cliente_id}`} className="text-marca-700">{p.cliente}</Link></Dato>
              <Dato etiqueta="Vehículo"><Link to={`/vehiculos/${p.vehiculo_id}`} className="text-marca-700">{p.patente}</Link></Dato>
              <Dato etiqueta="Kilometraje">{km(p.km)}</Dato>
              {deOrden && <Dato etiqueta="Orden de trabajo"><Link to={`/ordenes/${p.orden_id}`} className="text-marca-700">OT #{numero(p.orden_numero)}</Link></Dato>}
              <Dato etiqueta="Total"><span className="font-semibold">{money(p.total)}</span></Dato>
              <Dato etiqueta="Observaciones" className="col-span-2">{p.observaciones}</Dato>
            </dl>
          </Tarjeta>
        </div>
      </div>

      {anticipo && <ModalAnticipo clienteFijo={{ id: p.cliente_id, nombre: p.cliente } as any} presupuestoId={p.id} onCerrar={() => setAnticipo(false)} />}
      <Modal
        abierto={convertir}
        onCerrar={() => setConvertir(false)}
        titulo="Convertir en orden de trabajo"
        pie={<><Boton onClick={() => setConvertir(false)}>Cancelar</Boton><Boton variante="primario" cargando={conv.isPending} onClick={() => conv.mutate()}>Crear OT</Boton></>}
      >
        <div className="space-y-3">
          <p className="text-sm text-tenue">Se creará una OT con el cliente, el vehículo y todos los ítems del presupuesto. El presupuesto quedará vinculado a la OT.</p>
          <Campo label="Mecánico">
            <Select value={mec} onChange={(e) => setMec(e.target.value)}>
              <option value="">Sin asignar</option>
              {mecanicos.filter((m) => m.activo).map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
            </Select>
          </Campo>
          <Campo label="Fecha prometida"><Input type="date" value={prometida} onChange={(e) => setPrometida(e.target.value)} /></Campo>
        </div>
      </Modal>
    </>
  );
}
