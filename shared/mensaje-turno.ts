// Mensaje de WhatsApp de un turno de la agenda. El mismo texto sirve para el cliente y para reenviarlo a mano al grupo de los mecánicos.
// Sólo usa datos registrados del turno: lo que falta no aparece (sin líneas vacías ni «undefined»). No lleva precios, notas internas,
// teléfonos, documentos ni domicilios. La fecha y la hora son las que se cargaron en el turno (hora local del taller): no se convierten.
export interface DatosMensajeTurno {
  /** AAAA-MM-DD, tal como se guarda en el turno. */
  fecha: string;
  /** HH:MM, tal como se guarda en el turno. */
  hora?: string | null;
  cliente?: string | null;
  /** Marca y modelo, ya unidos (p. ej. «Peugeot 208»). */
  vehiculo?: string | null;
  /** Motivo o trabajos del turno; cada renglón es un trabajo. */
  motivo?: string | null;
  /** Nombre comercial del taller. */
  taller?: string | null;
}

const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const limpio = (v?: string | null) => v?.trim() || '';

/** «Miércoles 11/11» a partir de AAAA-MM-DD, sin depender de la zona horaria de quien lo genera. */
export function diaYFechaTurno(fecha: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!m) return '';
  const dia = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `${DIAS[dia]} ${m[3]}/${m[2]}`;
}

/** Renglones de trabajo del motivo: sin vacíos y sin viñetas que ya hubiera escrito la persona (se normalizan a «•»). */
export function trabajosDelMotivo(motivo?: string | null): string[] {
  return (motivo ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*•·]\s*/, '').trim())
    .filter(Boolean);
}

export function mensajeTurnoWhatsApp(d: DatosMensajeTurno): string {
  const dia = diaYFechaTurno(d.fecha);
  const hora = limpio(d.hora);
  const cliente = limpio(d.cliente);
  const vehiculo = limpio(d.vehiculo);
  const taller = limpio(d.taller);
  const trabajos = trabajosDelMotivo(d.motivo);
  const lineas = [
    '🔧 TURNO AGENDADO',
    dia && `📅 ${dia}`,
    hora && `🕗 Hora: ${hora} hs`,
    cliente && `👤 Cliente: ${cliente}`,
    vehiculo && `🚗 Vehículo: ${vehiculo}`,
  ].filter(Boolean) as string[];
  if (trabajos.length) {
    lineas.push('🛠️ Trabajo solicitado:');
    lineas.push(...(trabajos.length === 1 ? trabajos : trabajos.map((t) => `• ${t}`)));
  }
  return taller ? `${lineas.join('\n')}\n\n${taller}` : lineas.join('\n');
}
