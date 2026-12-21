// Incidente D1 del 21/12/2026 (docs/INCIDENTES.md): la búsqueda de vehículos por cliente vinculado usaba una subconsulta correlacionada que D1 evaluaba por
// cada vehículo (vehículos × clientes filas leídas). Se reescribió como subconsulta NO correlacionada; lo mismo la búsqueda de clientes por patente, y el
// conteo de artículos por categoría pasó a un conteo agrupado. Esta prueba fija dos cosas sobre SQLite real con todas las migraciones:
//   1. equivalencia: con datos aleatorios (vínculos vigentes y cerrados, otro taller, inactivos) la consulta nueva devuelve EXACTAMENTE lo mismo que la anterior;
//   2. forma del plan: la nueva no tiene subconsultas correlacionadas sobre clientes/vínculos (se evalúan una sola vez por solicitud).
// Los textos "antes" son copia de la versión reemplazada; los "después" replican worker/modules/maestros.ts y catalogo.ts (las pruebas de API cubren las rutas reales).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const RAIZ = path.resolve(__dirname, '../..');
let DatabaseSync: any = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  /* Node sin node:sqlite: se omite */
}

const NOMBRES = ['García', 'López', 'Martínez', 'Rodríguez', 'Fernández', 'Pérez', 'Gómez', 'Díaz', 'Sosa', 'Romero'];

function base() {
  const db = new DatabaseSync(':memory:');
  for (const m of fs.readdirSync(path.join(RAIZ, 'migrations')).sort()) db.exec(fs.readFileSync(path.join(RAIZ, 'migrations', m), 'utf8'));
  let semilla = 42;
  const azar = () => ((semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (const t of ['t1', 't2']) {
    db.prepare('INSERT INTO talleres (id, nombre) VALUES (?, ?)').run(t, `Taller ${t}`);
    for (let i = 0; i < 60; i++) db.prepare('INSERT INTO clientes (id, taller_id, codigo, nombre, activo) VALUES (?, ?, ?, ?, ?)').run(`${t}c${i}`, t, i + 1, `${NOMBRES[i % 10]} ${t} ${i}`, azar() < 0.9 ? 1 : 0);
    for (let i = 0; i < 80; i++) db.prepare('INSERT INTO vehiculos (id, taller_id, patente, activo) VALUES (?, ?, ?, ?)').run(`${t}v${i}`, t, `A${t === 't1' ? 'A' : 'B'}${String(i).padStart(3, '0')}${String.fromCharCode(65 + (i % 26))}Z`, azar() < 0.9 ? 1 : 0);
    for (let i = 0; i < 70; i++) {
      const cerrado = azar() < 0.3;
      db.prepare('INSERT INTO vehiculo_clientes (id, taller_id, vehiculo_id, cliente_id, relacion, vinculado_at, desvinculado_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(`${t}x${i}`, t, `${t}v${Math.floor(azar() * 80)}`, `${t}c${Math.floor(azar() * 60)}`, 'titular', '2026-01-01', cerrado ? '2026-06-01' : null);
    }
    for (let i = 0; i < 6; i++) db.prepare('INSERT INTO categorias_articulo (id, taller_id, nombre) VALUES (?, ?, ?)').run(`${t}k${i}`, t, `Categoría ${i}`);
    for (let i = 0; i < 50; i++) db.prepare('INSERT INTO articulos (id, taller_id, nombre, categoria_id, activo) VALUES (?, ?, ?, ?, ?)').run(`${t}a${i}`, t, `Artículo ${i}`, azar() < 0.15 ? null : `${t}k${Math.floor(azar() * 6)}`, azar() < 0.85 ? 1 : 0);
  }
  return db;
}

const VEH_ANTES = `SELECT v.id FROM vehiculos v WHERE v.taller_id = ? AND v.activo = 1 AND (v.patente LIKE ? OR EXISTS (SELECT 1 FROM vehiculo_clientes x WHERE x.taller_id = v.taller_id AND x.vehiculo_id = v.id AND x.desvinculado_at IS NULL AND x.cliente_id IN (SELECT id FROM clientes WHERE taller_id = v.taller_id AND nombre LIKE ?))) ORDER BY v.patente`;
const VEH_DESPUES = `SELECT v.id FROM vehiculos v WHERE v.taller_id = ? AND v.activo = 1 AND (v.patente LIKE ? OR v.id IN (SELECT x.vehiculo_id FROM vehiculo_clientes x JOIN clientes cl ON cl.taller_id = x.taller_id AND cl.id = x.cliente_id WHERE x.taller_id = ? AND x.desvinculado_at IS NULL AND cl.nombre LIKE ?)) ORDER BY v.patente`;
const CLI_ANTES = `SELECT c.id, (SELECT COUNT(*) FROM vehiculo_clientes x JOIN vehiculos v ON v.taller_id = x.taller_id AND v.id = x.vehiculo_id WHERE x.taller_id = c.taller_id AND x.cliente_id = c.id AND x.desvinculado_at IS NULL AND v.activo = 1) AS vehiculos FROM clientes c WHERE c.taller_id = ? AND (c.nombre LIKE ? OR EXISTS (SELECT 1 FROM vehiculo_clientes x JOIN vehiculos v ON v.taller_id = x.taller_id AND v.id = x.vehiculo_id WHERE x.taller_id = c.taller_id AND x.cliente_id = c.id AND x.desvinculado_at IS NULL AND v.patente LIKE ?)) ORDER BY c.codigo`;
const CLI_DESPUES = `SELECT c.id, (SELECT COUNT(*) FROM vehiculo_clientes x INDEXED BY idx_vehiculo_clientes_cliente JOIN vehiculos v ON v.taller_id = x.taller_id AND v.id = x.vehiculo_id WHERE x.taller_id = c.taller_id AND x.cliente_id = c.id AND x.desvinculado_at IS NULL AND v.activo = 1) AS vehiculos FROM clientes c WHERE c.taller_id = ? AND (c.nombre LIKE ? OR c.id IN (SELECT x.cliente_id FROM vehiculo_clientes x JOIN vehiculos v ON v.taller_id = x.taller_id AND v.id = x.vehiculo_id WHERE x.taller_id = ? AND x.desvinculado_at IS NULL AND v.patente LIKE ?)) ORDER BY c.codigo`;
const CAT_ANTES = `SELECT ca.id, (SELECT COUNT(*) FROM articulos a WHERE a.taller_id = ca.taller_id AND a.categoria_id = ca.id AND a.activo = 1) AS articulos FROM categorias_articulo ca WHERE ca.taller_id = ? ORDER BY ca.nombre`;
const CAT_DESPUES = `SELECT ca.id, COALESCE(n.articulos, 0) AS articulos FROM categorias_articulo ca LEFT JOIN (SELECT categoria_id, COUNT(*) AS articulos FROM articulos WHERE taller_id = ? AND activo = 1 AND categoria_id IS NOT NULL GROUP BY categoria_id) n ON n.categoria_id = ca.id WHERE ca.taller_id = ? ORDER BY ca.nombre`;

const filas = (db: any, sql: string, ...p: unknown[]) => db.prepare(sql).all(...p).map((r: any) => ({ ...r }));
const plan = (db: any, sql: string, ...p: unknown[]) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...p) as any[]).map((r) => String(r.detail));

describe.skipIf(!DatabaseSync)('consultas reescritas por el incidente D1: mismo resultado, sin correlación costosa', () => {
  const db = DatabaseSync ? base() : null;
  const TERMINOS = ['', 'a', 'gar', 'pérez', 'PEZ', 't1 1', 't2', 'AA0', 'AB0', '%', 'zzz', 'Z', 'ez t1 5'];

  it('vehículos por patente o cliente vinculado: idéntico para todos los términos y talleres', () => {
    for (const t of ['t1', 't2'])
      for (const q of TERMINOS) {
        const l = `%${q}%`;
        expect(filas(db, VEH_DESPUES, t, l, t, l)).toEqual(filas(db, VEH_ANTES, t, l, l));
      }
  });

  it('clientes por nombre o patente vinculada, con su conteo de vehículos: idéntico', () => {
    for (const t of ['t1', 't2'])
      for (const q of TERMINOS) {
        const l = `%${q}%`;
        expect(filas(db, CLI_DESPUES, t, l, t, l)).toEqual(filas(db, CLI_ANTES, t, l, l));
      }
  });

  it('artículos activos por categoría: idéntico', () => {
    for (const t of ['t1', 't2']) expect(filas(db, CAT_DESPUES, t, t)).toEqual(filas(db, CAT_ANTES, t));
  });

  it('las consultas nuevas no tienen subconsultas correlacionadas sobre clientes ni vínculos', () => {
    expect(plan(db, VEH_ANTES, 't1', '%a%', '%a%').some((d) => d.startsWith('CORRELATED LIST SUBQUERY'))).toBe(true); // el problema original
    expect(plan(db, VEH_DESPUES, 't1', '%a%', 't1', '%a%').some((d) => d.startsWith('CORRELATED'))).toBe(false);
    const cli = plan(db, CLI_DESPUES, 't1', '%a%', 't1', '%a%');
    expect(cli.some((d) => d.startsWith('CORRELATED') && !d.startsWith('CORRELATED SCALAR'))).toBe(false);
    expect(cli.some((d) => d.includes('idx_vehiculo_clientes_cliente (taller_id=? AND cliente_id=?'))).toBe(true);
    expect(plan(db, CAT_DESPUES, 't1', 't1').some((d) => d.startsWith('CORRELATED'))).toBe(false);
  });
});
