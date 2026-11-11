import { Insignia, type Tono } from './ui';
import { ESTADO_OT_LABEL, ESTADO_PRESUPUESTO_LABEL, ESTADO_TURNO_LABEL, type EstadoOT, type EstadoPresupuesto, type EstadoTurno } from '@shared/dominio';

export const TONO_OT: Record<EstadoOT, Tono> = {
  recibida: 'gris',
  diagnostico: 'violeta',
  en_reparacion: 'azul',
  esperando_repuestos: 'ambar',
  lista: 'verde',
  entregada: 'cian',
  cancelada: 'rojo',
};

export function EstadoOTBadge({ estado }: { estado: EstadoOT }) {
  return <Insignia tono={TONO_OT[estado]}>{ESTADO_OT_LABEL[estado]}</Insignia>;
}

/** `desdeOrden`: presupuesto creado desde una OT existente; «convertido» en ese caso significa que sus ítems se incorporaron a esa misma OT. */
export function EstadoPresupuestoBadge({ estado, vencido, desdeOrden }: { estado: EstadoPresupuesto; vencido?: boolean | number; desdeOrden?: boolean | number }) {
  if (vencido && (estado === 'pendiente' || estado === 'aprobado')) return <Insignia tono="rojo">Vencido</Insignia>;
  if (desdeOrden && estado === 'convertido') return <Insignia tono="azul">Incorporado a la OT</Insignia>;
  const t: Record<EstadoPresupuesto, Tono> = { pendiente: 'ambar', aprobado: 'verde', rechazado: 'rojo', convertido: 'azul', anulado: 'gris' };
  return <Insignia tono={t[estado]}>{ESTADO_PRESUPUESTO_LABEL[estado]}</Insignia>;
}

export function EstadoTurnoBadge({ estado }: { estado: EstadoTurno }) {
  const t: Record<EstadoTurno, Tono> = { agendado: 'gris', confirmado: 'azul', en_taller: 'violeta', completado: 'verde', cancelado: 'rojo', ausente: 'ambar' };
  return <Insignia tono={t[estado]}>{ESTADO_TURNO_LABEL[estado]}</Insignia>;
}

export function EstadoCobroBadge({ total, cobrado, estado, devuelto = 0 }: { total: number; cobrado: number; estado?: string; devuelto?: number }) {
  if (estado === 'anulada') return <Insignia tono="gris">Anulado</Insignia>;
  if (devuelto > 0 && devuelto >= total) return <Insignia tono="violeta">Devuelto</Insignia>;
  if (cobrado + devuelto >= total) return <Insignia tono="verde">Cobrado</Insignia>;
  if (cobrado > 0) return <Insignia tono="ambar">Cobro parcial</Insignia>;
  return <Insignia tono="rojo">Pendiente de cobro</Insignia>;
}
