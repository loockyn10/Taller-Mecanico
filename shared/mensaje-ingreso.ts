// Mensajes de WhatsApp al cliente por su orden de trabajo: el aviso de ingreso (con el enlace de seguimiento) y el aviso de vehículo listo para retirar.
// Sólo usan datos que existen: lo que falta (nombre, marca y modelo, enlace) simplemente no aparece. Ninguno se envía solo: se abre WhatsApp con el texto.
export interface DatosMensajeOrden {
  cliente?: string | null;
  /** Marca y modelo, ya unidos (p. ej. «Volkswagen Amarok»). */
  vehiculo?: string | null;
  patente: string;
  numero: number;
  taller?: string | null;
  /** Enlace de seguimiento; si el seguimiento no está disponible, el mensaje sale sin esa parte. */
  url?: string | null;
}

export function mensajeOrdenWhatsApp(d: DatosMensajeOrden): string {
  const cliente = d.cliente?.trim();
  const taller = d.taller?.trim();
  const veh = d.vehiculo?.trim();
  const sujeto = `tu vehículo${veh ? ` ${veh}` : ''}, patente ${d.patente}`;
  const partes = [
    `Hola${cliente ? `, ${cliente}` : ''}.`,
    `Te informamos que ${sujeto}, ingresó correctamente a nuestro taller${taller ? `, ${taller}` : ''}.`,
    `Orden de trabajo N.º ${String(d.numero).padStart(4, '0')}.`,
  ];
  if (d.url) partes.push(`Podés consultar el estado de la reparación en cualquier momento desde el siguiente enlace:\n${d.url}`);
  partes.push('Muchas gracias.');
  return partes.join('\n\n');
}

/**
 * Qué muestra la sección de pago del portal de seguimiento en este momento (ver `PagoPublico.situacion`):
 * sin importe confirmado no se promete el importe ni las formas de pago; ya saldada, no se ofrecen formas de pago.
 */
export type PagoEnPortal = 'sin_importe' | 'pendiente' | 'saldado' | 'cancelada';

export interface DatosMensajeListo {
  taller?: string | null;
  /** Cliente responsable de ESA orden (no el titular actual del vehículo). */
  cliente?: string | null;
  /** Marca y modelo, ya unidos. */
  vehiculo?: string | null;
  /** Sólo se usa si no hay marca ni modelo, para que el cliente sepa de qué vehículo se trata. */
  patente?: string | null;
  /** Enlace de seguimiento ACTIVO; sin él (desactivado, sin permiso) el mensaje no menciona ningún enlace. */
  url?: string | null;
  pago?: PagoEnPortal | null;
}

/** Aviso de vehículo listo para retirar. Promete en el portal sólo lo que el portal muestra hoy. */
export function mensajeListoWhatsApp(d: DatosMensajeListo): string {
  const taller = d.taller?.trim();
  const cliente = d.cliente?.trim();
  const vehiculo = d.vehiculo?.trim();
  const patente = d.patente?.trim();
  const url = d.url?.trim();
  const queVer =
    d.pago === 'pendiente'
      ? 'la información de tu reparación, el importe total y las formas de pago disponibles'
      : d.pago === 'saldado'
        ? 'la información de tu reparación y el importe total'
        : 'la información de tu reparación';
  const bloques = [
    taller && `🔧 ${taller}`,
    `¡Hola${cliente ? `, ${cliente}` : ''}! 👋\nTu vehículo ya se encuentra reparado y disponible para ser retirado.`,
    vehiculo ? `🚗 Vehículo: ${vehiculo}` : patente ? `🚗 Patente: ${patente}` : '',
    url && `Podés consultar ${queVer} en el siguiente enlace:\n🔗 ${url}`,
    '¡Muchas gracias por confiar en nosotros!',
  ].filter(Boolean);
  return bloques.join('\n\n');
}
